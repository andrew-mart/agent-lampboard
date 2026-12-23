// @ts-check

/** @param {string} text */
function words(text) {
  const tokens =
    text
      .toLowerCase()
      .replaceAll('ё', 'е')
      .match(/[\p{L}\p{N}]+/gu) ?? [];
  const common =
    /^(which|where|there|would|could|should|about|their|other|these|those|after|before|doing|using|another|когда|какой|какая|какие|почему|можно|будет|нужно|тогда|вопрос|тем[аеуы]|другой|теперь|первый|второй|предлагаю)$/u;
  return new Set(tokens.filter((t) => t.length >= 5 && !common.test(t)).map((t) => t.slice(0, 6)));
}

/**
 * The local part of the dispatcher may omit the network round trip, never author an answer.
 * A short first question, explicit change of subject, or a unique topic match is eligible.
 * @param {string} question
 * @param {readonly {id:number,title:string}[]} sections
 */
export function directRoute(question, sections) {
  const clean = question.trim();
  if (clean.length < 12 || clean.length > 210 || !/^[^\n?？]+[?？]$/u.test(clean)) return;
  const fresh =
    /^(?:(?:new|next|another) (?:question|topic)|(?:новая|следующая|другая|вторая) тема|(?:другой|следующий) вопрос)[. :—,-]+/iu;
  const back = /^(?:back to|returning to|верн[её]мся к|возвращаясь к)\s+/iu;
  const terms = words(clean);
  if (!terms.size) return;
  const matches = sections.filter((s) => [...words(s.title)].some((word) => terms.has(word)));
  const [match] = matches;
  const task = 'Answer the current question. Address any new restriction and update only this topic.';
  if (!sections.length || (fresh.test(clean) && !matches.length)) {
    const title = clean
      .replace(fresh, '')
      .replace(/[?？]$/u, '')
      .trim();
    if (title.length >= 5) return { section: 0, title: title.length > 80 ? title.slice(0, 79) + '…' : title, task };
  }
  if (matches.length !== 1 || !match || fresh.test(clean)) return;
  const count = [...words(match.title)].filter((word) => terms.has(word)).length;
  if (count < 2 && !back.test(clean)) return;
  return { section: match.id, title: match.title, task };
}
