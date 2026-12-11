const MAX_SECONDS = 60;  // largest time limit (fractions can take a while)
  const MAX_SESSION = 100; // largest session length
  let maxNumber = 10;      // largest number in a problem, set by the difficulty slider
  let sessionLength = 20;  // questions per session
  let mode = "mul";
  let fracKind = "same";   // fraction denominators: "same", "diff" or "multiple"
  let current = null;
  let done = 0;            // questions finished this session
  let score = 0;           // questions answered right on the first try
  let locked = false;      // showing right/wrong before moving on
  let waiting = false;     // wrong answer shown; Enter moves on
  let ended = false;
  let endedAt = 0;         // when the score screen appeared
  let overall = loadOverall();  // all sessions, kept in this browser
  let deadline = null;
  let totalMs = 0;
  let ticker = null;
  let pausedLeft = null;   // ms left on the bar while settings are open
  let panelOpen = false;

  const $ = (id) => document.getElementById(id);

  function randInt(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
  }

  function gcd(a, b) {
    return b ? gcd(b, a % b) : a;
  }

  function makeQuestion() {
    if (mode === "frac") {
      // Two proper fractions. Denominators go up to the difficulty, but at
      // least 4 so the easiest setting isn't always 1/2 + 1/2.
      // "same" keeps the denominators equal, "diff" makes them differ,
      // "multiple" makes one a multiple of the other (1/3 + 1/6).
      const top = Math.max(maxNumber, 4);
      let b, d;
      if (fracKind === "multiple") {
        // Every pair like 3 and 6 up to the limit, equally likely, either way round
        const pairs = [];
        for (let s = 2; s * 2 <= top; s++) {
          for (let m = s * 2; m <= top; m += s) pairs.push([s, m]);
        }
        [b, d] = pairs[randInt(0, pairs.length - 1)];
        if (Math.random() < 0.5) [b, d] = [d, b];
      } else {
        b = randInt(2, top);
        d = b;
        if (fracKind === "diff") while (d === b) d = randInt(2, top);
      }
      const a = randInt(1, b - 1);
      const c = randInt(1, d - 1);
      const num = a * d + c * b;
      const den = b * d;
      const g = gcd(num, den);
      return { a, b, c, d, num: num / g, den: den / g };  // answer in lowest terms
    }
    const x = randInt(1, maxNumber);
    const y = randInt(1, maxNumber);
    if (mode === "mul") return { a: x, b: y, answer: x * y };
    // division: dividend = x * y, so it always divides evenly
    return { a: x * y, b: x, answer: y };
  }

  // The numerator box is #answer in every mode; fractions add #den below it
  function makeInput(id = "answer") {
    const input = document.createElement("input");
    input.type = "text";
    input.id = id;
    input.className = "ans";
    input.autocomplete = "off";
    input.inputMode = "numeric";
    input.addEventListener("input", () => {
      input.value = input.value.replace(/[^0-9]/g, "");
      fitAnswer(input);
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") return check();
      if (mode !== "frac" || input.readOnly) return;
      // "/" or arrows hop between numerator and denominator;
      // Backspace in an empty denominator goes back up
      const toDen = id === "answer" && (e.key === "/" || e.key === "ArrowDown");
      const toNum = id === "den" && (e.key === "ArrowUp" || (e.key === "Backspace" && input.value === ""));
      if (toDen || toNum || e.key === "/") e.preventDefault();
      if (toDen) $("den").focus();
      if (toNum) $("answer").focus();
    });
    return input;
  }

  // Answer box is exactly as wide as its digits, so it lines up under the numbers
  function fitAnswer(input = $("answer")) {
    input.style.width = `calc(${Math.max(1, input.value.length)}ch + 0.05em)`;
  }

  function fracHTML(n, d, cls = "") {
    return `<span class="frac ${cls}"><span>${n}</span><span class="fbar"></span><span>${d}</span></span>`;
  }

  // × and ÷ use the same column: first number, sign and second number,
  // bar, then the answer right under it. Fractions go in a row instead:
  // a/b + c/d = ?/?
  function renderProblem() {
    const box = $("problem");
    box.classList.toggle("fracmode", mode === "frac");
    if (mode === "frac") {
      box.innerHTML = `
        <div class="eq">
          ${fracHTML(current.a, current.b)}
          <span class="op">+</span>
          ${fracHTML(current.c, current.d)}
          <span class="op">=</span>
          <span class="slot" id="slot">
            <span class="frac" id="answerFrac"><span class="fbar"></span></span>
            <span class="mark" id="mark"></span>
          </span>
        </div>`;
      const frac = $("answerFrac");
      frac.prepend(makeInput("answer"));
      frac.append(makeInput("den"));
    } else {
      const sign = mode === "mul" ? "×" : "÷";
      box.innerHTML = `
        <div class="stack">
          <div class="line"><span>${current.a}</span></div>
          <div class="line"><span class="op">${sign}</span><span>${current.b}</span></div>
          <div class="bar"></div>
          <div class="line" id="answerLine"><span class="op mark" id="mark"></span></div>
        </div>`;
      $("answerLine").appendChild(makeInput());
    }
    // Don't pull focus out of the settings panel while it's open
    if (!panelOpen) $("answer").focus();
  }

  // Returns the time limit in seconds, or 0 for no limit
  function getLimit() {
    const raw = $("limit").value.trim();
    const v = Number(raw);
    if (raw === "" || !(v >= 1)) return 0;
    return Math.min(v, MAX_SECONDS);
  }

  function stopTimer() {
    cancelAnimationFrame(ticker);
    deadline = null;
    pausedLeft = null;
    $("timerbar").classList.remove("on");
  }

  function startTimer() {
    stopTimer();
    const limit = getLimit();
    if (!limit) return;
    totalMs = limit * 1000;
    deadline = Date.now() + totalMs;
    $("timerbar").classList.add("on");
    $("fill").classList.remove("low");
    $("fill").style.width = "100%";
    if (panelOpen) pauseTimer();
    else ticker = requestAnimationFrame(tick);
  }

  // Hold the bar where it is while settings are open
  function pauseTimer() {
    if (deadline === null || pausedLeft !== null) return;
    cancelAnimationFrame(ticker);
    pausedLeft = Math.max(0, deadline - Date.now());
  }

  function resumeTimer() {
    if (pausedLeft === null) return;
    deadline = Date.now() + pausedLeft;
    pausedLeft = null;
    ticker = requestAnimationFrame(tick);
  }

  function tick() {
    const leftMs = Math.max(0, deadline - Date.now());
    const fill = $("fill");
    fill.style.width = (leftMs / totalMs * 100) + "%";
    fill.classList.toggle("low", leftMs <= 3000);
    if (leftMs <= 0) {
      timeUp();
    } else {
      ticker = requestAnimationFrame(tick);
    }
  }

  function timeUp() {
    finish(false);
  }

  // Show the result. Right: answer turns green, then move on.
  // Wrong: keep the typed answer in red with an X, put the correct answer
  // on the line below, and wait for Enter.
  function finish(right) {
    locked = true;
    stopTimer();
    restartListening();
    const q = current;
    const inputs = document.querySelectorAll(".ans");
    inputs.forEach((input) => {
      input.readOnly = true;
      input.classList.add(right ? "good" : "bad");
    });
    if (right) {
      setTimeout(() => {
        if (current === q) resolve(true);  // skip if settings started a new session
      }, 300);
    } else {
      $("mark").innerHTML = `
        <svg viewBox="0 0 24 24" width="0.55em" height="0.55em" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" aria-label="Wrong">
          <line x1="5" y1="5" x2="19" y2="19"/><line x1="19" y1="5" x2="5" y2="19"/>
        </svg>`;
      if (mode === "frac") {
        $("slot").insertAdjacentHTML("beforeend", fracHTML(q.num, q.den, "fix"));
      } else {
        $("answerLine").insertAdjacentHTML("afterend", `<div class="line fix">${q.answer}</div>`);
      }
      waiting = true;
    }
  }

  function loadOverall() {
    try {
      return JSON.parse(localStorage.getItem("mathOverall")) || { right: 0, total: 0 };
    } catch (e) {
      return { right: 0, total: 0 };
    }
  }

  function saveOverall() {
    try {
      localStorage.setItem("mathOverall", JSON.stringify(overall));
    } catch (e) {
      // storage unavailable; overall score just won't persist
    }
  }

  // Called when a question is finished (answered right, or time ran out)
  function resolve(rightFirstTry) {
    if (rightFirstTry) score++;
    overall.total++;
    if (rightFirstTry) overall.right++;
    saveOverall();
    done++;
    if (done >= sessionLength) {
      endSession();
    } else {
      next();
    }
  }

  function next() {
    current = makeQuestion();
    locked = false;
    waiting = false;
    skipHeard();
    renderProblem();
    startTimer();
  }

  function endSession() {
    ended = true;
    stopTimer();
    $("problem").innerHTML = `
      <div class="done">
        <div class="label">Score</div>
        <div class="score">${score} / ${sessionLength}</div>
        <div class="overall">Overall: ${overall.right} / ${overall.total}</div>
        <button id="again">Play again</button>
      </div>`;
    // Ignore the click from the same Enter press that finished the last question
    endedAt = Date.now();
    $("again").onclick = () => {
      if (Date.now() - endedAt > 500) newSession();
    };
  }

  function newSession() {
    ended = false;
    done = 0;
    score = 0;
    next();
  }

  function check() {
    if (waiting) {
      waiting = false;
      resolve(false);
      return;
    }
    if (!current || locked) return;
    const raw = $("answer").value.trim();
    if (mode === "frac") {
      // Any equal fraction counts (2/4 for 1/2); a half-filled answer just
      // moves the cursor to the empty box
      const den = $("den").value.trim();
      if (raw === "") return $("answer").focus();
      if (den === "") return $("den").focus();
      finish(Number(den) > 0 && Number(raw) * current.den === current.num * Number(den));
      return;
    }
    if (raw === "") return;
    finish(Number(raw) === current.answer);
  }

  const TABS = { mul: "tabMul", div: "tabDiv", frac: "tabFrac" };

  function setMode(m) {
    mode = m;
    for (const [key, id] of Object.entries(TABS)) {
      $(id).classList.toggle("on", m === key);
      $(id).setAttribute("aria-pressed", String(m === key));
    }
    $("fracSetting").hidden = m !== "frac";
    // Voice answers only understand whole numbers
    if (SpeechRec) {
      if (m === "frac" && voiceOn) toggleVoice();
      $("voice").disabled = m === "frac";
      updateVoiceButton();
    }
    refreshVoiceHints();
    newSession();
  }

  const FRAC_TABS = { same: "fracSame", diff: "fracDiff", multiple: "fracMultiple" };

  function setFracKind(k) {
    fracKind = k;
    for (const [key, id] of Object.entries(FRAC_TABS)) {
      $(id).classList.toggle("on", k === key);
      $(id).setAttribute("aria-pressed", String(k === key));
    }
    newSession();
  }

  // Settings panel
  function setPanel(open) {
    panelOpen = open;
    $("panel").classList.toggle("open", open);
    $("backdrop").classList.toggle("open", open);
    $("menuBtn").setAttribute("aria-expanded", String(open));
    if (open) {
      pauseTimer();
      $("closeBtn").focus();
    } else {
      resumeTimer();
      const target = $("answer") || $("again");
      if (target) target.focus();
    }
  }

  // Session length box: digits only, 1 to 100; changing it starts a new session
  $("count").addEventListener("input", () => {
    const box = $("count");
    box.value = box.value.replace(/[^0-9]/g, "").slice(0, 3);
    const v = Number(box.value);
    if (box.value === "" || v < 1) return;
    if (v > MAX_SESSION) box.value = String(MAX_SESSION);
    sessionLength = Math.min(v, MAX_SESSION);
    newSession();
  });

  // Time limit box: digits only, max 10; changing it restarts the bar
  $("limit").addEventListener("input", () => {
    const limitBox = $("limit");
    limitBox.value = limitBox.value.replace(/[^0-9]/g, "").slice(0, 2);
    if (Number(limitBox.value) > MAX_SECONDS) limitBox.value = String(MAX_SECONDS);
    if (current && !ended) startTimer();
  });

  // Difficulty slider: moves smoothly, settles on a whole number (2 to 10)
  const slider = $("difficulty");
  const GRADIENT = [[34, 197, 94], [132, 204, 22], [234, 179, 8], [249, 115, 22], [239, 68, 68]];
  let sliderAnim = null;

  // Color at t (0 to 1) along the track's gradient, so the knob matches what's under it
  function gradientColor(t) {
    const pos = Math.min(Math.max(t, 0), 1) * (GRADIENT.length - 1);
    const i = Math.min(Math.floor(pos), GRADIENT.length - 2);
    const f = pos - i;
    const rgb = GRADIENT[i].map((v, k) => Math.round(v + (GRADIENT[i + 1][k] - v) * f));
    return `rgb(${rgb.join(", ")})`;
  }

  function paintSlider() {
    const v = Number(slider.value);
    const t = (v - Number(slider.min)) / (Number(slider.max) - Number(slider.min));
    slider.style.setProperty("--thumb", gradientColor(t));
  }

  // Glide the knob to a value instead of jumping
  function glideSlider(to) {
    cancelAnimationFrame(sliderAnim);
    const from = Number(slider.value);
    const start = performance.now();
    const step = (now) => {
      const k = Math.min(1, (now - start) / 160);
      slider.value = from + (to - from) * (1 - Math.pow(1 - k, 3));
      paintSlider();
      if (k < 1) sliderAnim = requestAnimationFrame(step);
    };
    sliderAnim = requestAnimationFrame(step);
  }

  function setDifficulty(n) {
    if (n === maxNumber) return;
    maxNumber = n;
    refreshVoiceHints();
    newSession();
  }

  slider.addEventListener("input", () => {
    cancelAnimationFrame(sliderAnim);
    paintSlider();
  });
  slider.addEventListener("change", () => {
    const n = Math.round(Number(slider.value));
    glideSlider(n);
    setDifficulty(n);
  });
  // Arrow keys move one whole step
  slider.addEventListener("keydown", (e) => {
    const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const n = Math.min(Math.max(Math.round(Number(slider.value)) + step, Number(slider.min)), Number(slider.max));
    glideSlider(n);
    setDifficulty(n);
  });

  // Voice answers: say the number and it is entered and checked.
  const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine",
    "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen",
    "eighteen", "nineteen"];
  const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
  // Words the recognizer often writes in place of a number, mostly when a
  // short one like "six" is said on its own
  const SOUNDS_LIKE = {
    won: 1, wan: 1, juan: 1,
    to: 2, too: 2, tu: 2,
    tree: 3, free: 3,
    for: 4, fore: 4, forth: 4, fourth: 4,
    fine: 5, fife: 5, fifth: 5,
    sicks: 6, sics: 6, sick: 6, sex: 6, sixth: 6,
    seventh: 7,
    ate: 8, eighth: 8,
    nein: 9, ninth: 9,
    tin: 10, then: 10, tenth: 10,
    fourty: 40
  };
  const NUMBER_WORDS = new Map([
    ...ONES.map((w, n) => [w, n]),
    ...TENS.map((w, n) => [w, n * 10]).filter(([w]) => w),
    ...Object.entries(SOUNDS_LIKE),
  ]);

  // 54 -> "fifty four"
  function numberWords(n) {
    if (n === 100) return "one hundred";
    if (n < 20) return ONES[n];
    return TENS[Math.floor(n / 10)] + (n % 10 ? " " + ONES[n % 10] : "");
  }

  // Every answer the current settings can produce; given to the recognizer as hints
  function possibleAnswers() {
    const answers = new Set();
    for (let x = 1; x <= maxNumber; x++) {
      if (mode === "div") answers.add(x);
      else for (let y = 1; y <= maxNumber; y++) answers.add(x * y);
    }
    return [...answers];
  }

  // More speech could still turn this into a different possible answer:
  // "six" -> "sixteen" or "sixty", "twenty" -> "twenty four", "one" -> "one hundred".
  // Division answers stop at 10, so none of them can.
  function couldGrow(n) {
    return possibleAnswers().some((m) =>
      n === 1 ? m === 100
      : n < 10 ? m === n + 10 || Math.floor(m / 10) === n
      : n >= 20 && n % 10 === 0 && m > n && m < n + 10);
  }

  // Every number in the text, in order: "20 for" -> [24], "one hundred" -> [100]
  function numbersIn(text) {
    const found = [];
    let cur = null;
    const flush = () => {
      if (cur !== null) found.push(cur);
      cur = null;
    };
    for (const tok of text.toLowerCase().split(/[^a-z0-9]+/)) {
      if (!tok) continue;
      if (tok === "hundred") {
        cur = (cur !== null && cur < 10 ? cur : 1) * 100;
        continue;
      }
      const v = /^\d+$/.test(tok) ? Number(tok) : NUMBER_WORDS.get(tok);
      if (v === undefined) {
        flush();
      } else if (cur !== null && cur >= 20 && cur < 100 && cur % 10 === 0 && v < 10) {
        cur += v;  // "twenty five" -> 25
      } else {
        flush();
        cur = v;
      }
    }
    flush();
    return found;
  }

  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  const voiceLang = /^en\b/i.test(navigator.language) ? navigator.language : "en-US";
  let voiceOn = false;
  let recognizer = null;
  let useLocal = false;      // on-device recognition: faster, and accepts number hints
  let hintsOK = true;        // false if the recognizer refuses number hints
  let heard = null;          // the latest results from the recognizer
  let usedResult = 0;        // results before this index are used up or stale,
  let usedSeq = [];          // and so are these numbers at the start of that one
  let pendingMatch = null;   // short wait before accepting a mid-sentence match
  let restartDelay = 0;

  function updateVoiceButton() {
    const btn = $("voice");
    btn.classList.toggle("on", voiceOn);
    btn.setAttribute("aria-pressed", String(voiceOn));
    btn.title = mode === "frac" ? "Voice answers don't work with fractions"
      : voiceOn ? "Voice answers on" : "Voice answers off";
  }

  function setupVoice() {
    if (!SpeechRec) {
      $("voice").disabled = true;
      $("voice").title = "Voice answers need Chrome, Edge or Safari";
      return;
    }
    recognizer = new SpeechRec();
    recognizer.continuous = true;
    recognizer.interimResults = true;  // react while still speaking, not after a pause
    recognizer.maxAlternatives = 5;    // check the recognizer's other guesses too
    recognizer.onresult = onVoiceResult;
    recognizer.onstart = () => {
      heard = null;
      usedResult = 0;
      usedSeq = [];
    };
    // Keep listening until voice is turned off
    recognizer.onend = () => {
      if (voiceOn) setTimeout(startListening, restartDelay);
      restartDelay = 0;
    };
    recognizer.onerror = (e) => {
      if (e.error === "aborted" || e.error === "no-speech") return;
      if (e.error === "phrases-not-supported") {
        hintsOK = false;
      } else if (useLocal && e.error === "language-not-supported") {
        // On-device can't run: fall back to the regular recognizer. Not for
        // other errors: without the number hints one-word answers get lost.
        useLocal = false;
      } else if (e.error === "not-allowed" || e.error === "service-not-allowed") {
        voiceOn = false;
        updateVoiceButton();
      } else {
        restartDelay = 1000;  // network or mic trouble: don't retry in a tight loop
      }
    };
  }

  // Settings take effect when listening (re)starts
  function configureRecognizer() {
    recognizer.lang = voiceLang;
    if ("processLocally" in recognizer) recognizer.processLocally = useLocal;
    if ("phrases" in recognizer && window.SpeechRecognitionPhrase) {
      recognizer.phrases = useLocal && hintsOK
        ? possibleAnswers().flatMap((n) => [
            // 2: at 3 "six" comes out as "sixty sixty six" when others are
            // talking; at 1 "two" isn't heard at all
            new SpeechRecognitionPhrase(String(n), 2),
            new SpeechRecognitionPhrase(numberWords(n), 2),
          ])
        : [];
    }
  }

  // Use on-device recognition if the browser has it: only it takes the number
  // hints, and without them one-word answers like "six" are often missed.
  // Resolves once that's known, so listening can start with the hints on
  // instead of being switched over mid-start. A download carries on after.
  async function tryLocal() {
    if (!SpeechRec.available || !("processLocally" in recognizer)) return;
    const opts = { langs: [voiceLang], processLocally: true };
    try {
      const status = await SpeechRec.available(opts);
      if (status === "available") useLocal = true;
      else if (status === "downloadable" || status === "downloading") installLocal(opts);
    } catch (e) {
      // keep using the regular recognizer
    }
  }

  // Download on-device recognition, then switch to it
  async function installLocal(opts) {
    try {
      if (await SpeechRec.install(opts) && voiceOn && !useLocal) {
        useLocal = true;
        recognizer.abort();  // onend restarts it on-device
      }
    } catch (e) {
      // keep using the regular recognizer
    }
  }

  // New mode or difficulty: restart so the number hints match
  function refreshVoiceHints() {
    if (voiceOn && useLocal && recognizer) recognizer.abort();
  }

  function cancelPending() {
    clearTimeout(pendingMatch);
    pendingMatch = null;
  }

  function onVoiceResult(e) {
    heard = e.results;
    // Nothing is being asked right now, so what's heard now can't count later
    if (ended || !current || panelOpen || locked) {
      cancelPending();
      useUpTo(heard.length - 1);
      return;
    }
    let stillMatches = false;
    for (let i = Math.max(e.resultIndex, usedResult); i < heard.length; i++) {
      const r = useResult(heard[i], i);
      if (r === true) return;
      if (r === "wait") stillMatches = true;
    }
    // The short wait keeps running while the answer is still what's heard:
    // other sounds in the room make the recognizer send updates nonstop
    if (!stillMatches) cancelPending();
  }

  // How many numbers at the start of `nums` are ones already used up
  function usedPrefix(nums) {
    let n = 0;
    while (n < usedSeq.length && n < nums.length && nums[n] === usedSeq[n]) n++;
    return n;
  }

  // Reads one result; returns true once it has answered the question, or
  // "wait" when the answer was heard but more speech could still change it
  function useResult(result, index) {
    const guesses = [];
    for (let j = 0; j < result.length; j++) {
      let nums = numbersIn(result[j].transcript);
      if (index === usedResult) nums = nums.slice(usedPrefix(nums));
      if (nums.length) guesses.push(nums[nums.length - 1]);
    }
    if (!guesses.length) return false;

    const answer = current.answer;
    if (guesses.includes(answer)) {
      // Right. Mid-sentence, wait a moment only if "six" could still become "sixteen".
      if (result.isFinal || !couldGrow(answer)) {
        cancelPending();
        answerByVoice(answer, index);
        return true;
      }
      $("answer").value = String(answer);  // show it was heard
      fitAnswer();
      if (!pendingMatch) {
        pendingMatch = setTimeout(() => {
          pendingMatch = null;
          answerByVoice(answer, index);
        }, 250);
      }
      return "wait";
    }
    // A number no question here has as its answer ("sixty" when dividing) is
    // a mishearing: show it, but don't mark it wrong
    if (result.isFinal && possibleAnswers().includes(guesses[0])) {
      answerByVoice(guesses[0], index);
      return true;
    }
    $("answer").value = String(guesses[0]);  // show what's being heard
    fitAnswer();
    return false;
  }

  function answerByVoice(n, index) {
    if (ended || !current || panelOpen || locked) return;
    useUpTo(index);
    $("answer").value = String(n);
    fitAnswer();
    check();
  }

  // Everything heard so far, up to result `index`, is used up. A result
  // still in progress stays open: numbers said after this point still count,
  // so a quick next answer isn't lost if it joins the same result. The used
  // numbers are kept, not just counted: a short word like "two" sometimes
  // never gets a final result, and the next word then replaces it in the
  // same result instead of being added after it.
  function useUpTo(index) {
    if (index < usedResult) return;
    const result = heard && heard[index];
    if (!result || result.isFinal) {
      usedResult = index + 1;
      usedSeq = [];
    } else {
      const seq = numbersIn(result[0].transcript);
      // keep the longer list if the result only dropped numbers it had before
      if (index !== usedResult || usedPrefix(seq) < seq.length) usedSeq = seq;
      usedResult = index;
    }
  }

  // Ignore everything heard so far, so speech from one question can't
  // answer the next
  function skipHeard() {
    cancelPending();
    if (heard) useUpTo(heard.length - 1);
  }

  // Start listening afresh (onend starts it again) so the next answer lands
  // in a new result: a short answer like "two" often never gets a final
  // result, and what's said next then replaces it in the same result, where
  // it can look like the old answer heard again. Done once, as soon as an
  // answer is judged, so the ~40ms gap falls while the result is being shown
  // and not just as the next question appears.
  function restartListening() {
    if (voiceOn && recognizer) recognizer.abort();
  }

  function startListening() {
    if (!voiceOn) return;
    try {
      configureRecognizer();
    } catch (e) {
      hintsOK = false;
    }
    try {
      recognizer.start();
    } catch (e) {
      // already listening
    }
  }

  async function toggleVoice() {
    voiceOn = !voiceOn;
    cancelPending();
    updateVoiceButton();
    if (voiceOn) {
      if (!useLocal) await tryLocal();
      startListening();
    } else {
      recognizer.abort();
    }
  }

  document.addEventListener("keydown", (e) => {
    // Esc opens and closes the settings panel
    if (e.key === "Escape") {
      e.preventDefault();
      setPanel(!panelOpen);
      return;
    }
    // Enter starts a new session from the score screen. Only when nothing is
    // focused: the same Enter press that finishes the last question must not
    // skip past the score, and Enter on the button clicks it anyway.
    if (ended && e.key === "Enter" && e.target === document.body && Date.now() - endedAt > 500) {
      newSession();
    }
    // Enter moves on from a wrong answer even if the answer box lost focus
    // (when it has focus, its own Enter handler already does this)
    // Same for a half-filled fraction: Enter jumps back to the empty box
    if ((waiting || (mode === "frac" && !locked && !ended)) && !panelOpen &&
        e.key === "Enter" && e.target === document.body) {
      check();
    }
  });

  $("menuBtn").onclick = () => setPanel(true);
  $("closeBtn").onclick = () => setPanel(false);
  $("backdrop").onclick = () => setPanel(false);
  $("tabMul").onclick = () => setMode("mul");
  $("tabDiv").onclick = () => setMode("div");
  $("tabFrac").onclick = () => setMode("frac");
  for (const [key, id] of Object.entries(FRAC_TABS)) $(id).onclick = () => setFracKind(key);
  $("voice").onclick = toggleVoice;

  paintSlider();
  setupVoice();
  newSession();