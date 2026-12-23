// @ts-check

/** @param {string} text */
function clean(text) {
  return text.trim().replace(/\s+([,.?!:;])/gu, '$1');
}

/**
 * V3 can delay the final transcript until it speaks. Only forward new speech to
 * the dispatcher, even when Codex later repeats the whole turn with punctuation.
 * @param {(text:string,final:boolean)=>void} emit
 */
export function meetingSpeech(emit) {
  let pending = '';
  let committed = '';
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let pause;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let deadline;
  function stop() {
    clearTimeout(pause);
    clearTimeout(deadline);
    pending = '';
  }
  function remainder() {
    const text = clean(pending);
    return committed ? text.replace(/^[.,?!:;]+\s*/u, '') : text;
  }
  function flush() {
    const line = remainder();
    stop();
    if (!line) return;
    committed = (committed + ' ' + line).trim().slice(-24000);
    emit(line, true);
  }
  return {
    /** @param {string} delta */
    add(delta) {
      if (!pending) deadline = setTimeout(flush, 8000);
      pending += delta;
      clearTimeout(pause);
      const current = remainder();
      if (current) emit(current, false);
      pause = setTimeout(flush, /[?？]$/.test(pending.trim()) ? 400 : 1000);
    },
    /** @param {string} text */
    finish(text) {
      const full = clean(text);
      if (!committed && full) pending = full;
      else if (full.startsWith(committed)) pending = full.slice(committed.length);
      flush();
      committed = '';
    },
    flush,
    stop,
  };
}
