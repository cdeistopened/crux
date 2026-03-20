const BANNED_PATTERNS: RegExp[] = [
  /\b(f+u+c*k+)\b/gi,
  /\b(s+h+i+t+)\b/gi,
  /\b(b+i+t+c+h+)\b/gi,
  /\b(a+s+s+h*o+l+e+)\b/gi,
  /\b(d+i+c+k+)\b/gi,
  /\b(p+u+s+s+y+)\b/gi,
  /\b(m+o+t+h+e+r+f+u+c+k+)\b/gi,
  /\b(c+u+n+t+)\b/gi,
  /\b(f+a+g+)\b/gi,
  /\b(c+o+c+k+)\b/gi,
  /\b(b+a+s+t+a+r+d+)\b/gi,
  /\bn+i+g+g+e*r*\b/gi,
  /\bk+i+k+e+\b/gi,
  /\bf+a+g+g*o*t+\b/gi,
  /\bchink\b/gi,
  /\bspic\b/gi,
  /\bslant\b/gi,
  /\btranny\b/gi,
  /\bretard(ed)?\b/gi,
  /\bcripple(d)?\b/gi,
  /\btowel\s*head\b/gi,
  /\bsand\s*nigger\b/gi,
  /\bgo\s*back\s*to\s*(your|ur)\s*country\b/gi,
  /\bkill\b/gi,
  /\bmurder\b/gi,
  /\bshoot\b/gi,
  /\bstab\b/gi,
  /\bhang\b/gi,
  /\bbeat\b/gi,
  /\battack\b/gi,
  /\bslaughter\b/gi,
  /\bburn\b/gi,
  /\bdestroy\b/gi,
  /\btorture\b/gi,
  /\bsex(ual)?\b/gi,
  /\borgy\b/gi,
  /\bporn\b/gi,
  /\bpenis\b/gi,
  /\bvagina\b/gi,
  /\bboob(s)?\b/gi,
  /\btits?\b/gi,
  /\bjerk\s*off\b/gi,
  /\bhandjob\b/gi,
  /\bblowjob\b/gi,
  /\bfellatio\b/gi,
  /\bkill\s*yourself\b/gi,
  /\bgo\s*die\b/gi,
  /\byou\s*should\s*die\b/gi,
  /\bi\s*will\s*(hurt|kill|find)\s*you\b/gi,
  /\byou\s*(?:are|re)?\s*(worthless|useless|garbage|trash)\b/gi
];

const EMAIL_PATTERN = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const PHONE_PATTERN = /(?<!\d)(?:\+?\d[\d\s().-]{6,}\d)(?!\d)/g;
const IBAN_PATTERN = /\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/gi;

export function sanitizeAIOutput(text: string): string {
  let cleaned = text;

  for (const pattern of BANNED_PATTERNS) {
    cleaned = cleaned.replace(pattern, '');
  }

  return cleaned.replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

export function redactPII(text: string): string {
  return text
    .replace(EMAIL_PATTERN, '[redacted-email]')
    .replace(PHONE_PATTERN, '[redacted-phone]')
    .replace(IBAN_PATTERN, '[redacted-iban]');
}
