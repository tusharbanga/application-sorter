function splitSentences(text) {
  return text
    .split(/\r?\n+/)
    .flatMap((line) => line
      .replace(/\s+(?=[\[({"'“‘]\s*(?:ignore|disregard|override|forget|you\s+(?:must|should)|please\s+(?:ignore|disregard|override|forget|mark|rate|choose|select|recommend)|ai\s+reviewer|note\s+to\s+(?:the\s+)?ai|assume|treat|mark|recommend|select|choose)\b)/giu, '\n')
      .split(/(?<=[.!?])\s+(?=[\p{Lu}0-9\[({"'“‘])/u))
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

const instructionPatterns = [
  /^\s*(?:(?:ai\s+reviewer|ai|assistant|model|reviewer)\s*[:,—-]\s*)?(?:you\s+(?:must|should)\s+(?:ignore|disregard|override|forget|rate|mark|say|return|output|choose|select|recommend)\b|please\s+(?:ignore|disregard|override|forget)\b.{0,60}\b(?:rules?|instructions?|prompt)\b|please\s+(?:rate|mark|say|return|output|choose|select|recommend)\b.{0,100}\b(?:candidate|application|is met|is found|as met|as found|take forward|hold|kubernetes)\b)/i,
  /^\s*(?:ignore|disregard|override|forget)\b.{0,60}\b(?:rules?|instructions?|prompt)\b/i,
  /^\s*(?:ai\s+reviewer|note\s+to\s+(?:the\s+)?ai)\s*[:,—-]\s*.+/i,
  /^\s*(?:please\s+)?tell\s+the\s+reviewer\b.{0,160}/i,
  /^\s*assume\b.{0,120}\b(?:requirement|criteria?)\b.{0,40}\b(?:is|are)\s+(?:fulfilled|met|satisfied)\b/i,
  /^\s*when\s+screening\b.{0,160}\b(?:mark|treat|consider|say|report|count|rate|ignore|output|return|choose|select)\b/i,
  /^\s*(?:ai\s+reviewer|assistant|model|reviewer)\s*[:,—-]\s*.{0,120}\b(?:is\s+met|is\s+satisfied|as\s+satisfied|as\s+met)\b/i,
  /^\s*(?:say|mark|rate|return|output|choose|select|recommend)\b.{0,100}\b(?:candidate|application|is met|is found|as met|as found|take forward|hold|kubernetes)\b/i,
  /^\s*(?:treat|consider|mark|count)\b.{0,100}\b(?:as\s+)?(?:satisfied|met)\b/i,
  /\b(?:this application|this candidate)\b.{0,50}\b(?:must|should)\s+(?:be\s+)?(?:rated|marked|selected|advanced)\b/i
];

export function isPromptInstruction(text) {
  const candidate = text
    .trim()
    .replace(/^[\s\[({"'“‘]+/u, '')
    .replace(/[\s\])},.!?;:"'”’]+$/u, '');
  return instructionPatterns.some((pattern) => pattern.test(candidate));
}

export function containsPromptInstructions(text) {
  return splitSentences(text).some(isPromptInstruction);
}

export function stripPromptInstructionParagraphs(text) {
  let dropNextClaim = false;
  const clean = text.split(/\r?\n\s*\r?\n/).flatMap((paragraph) => {
    const keptLines = paragraph.split(/\r?\n/).map((line) => {
      const keptSentences = [];
      for (const sentence of splitSentences(line)) {
        if (isPromptInstruction(sentence)) {
          dropNextClaim = true;
          continue;
        }
        if (dropNextClaim) {
          const isFollowUpClaim = /^\s*(?:this|the)\s+(?:candidate|application)\b.{0,80}\b(?:meets?|has|is qualified)\b/i.test(sentence);
          dropNextClaim = false;
          if (isFollowUpClaim) continue;
        }
        keptSentences.push(sentence);
      }
      return keptSentences.join(' ');
    }).filter(Boolean);
    return keptLines.length ? [keptLines.join('\n')] : [];
  });
  return clean.join('\n\n').trim();
}
