/**
 * AI 同学的三道后置过滤器（docs §3.2）。
 *
 * 设计原则：宁可问得笨，不可讲得对。任何违规一律退回脚本模板，
 * 绝不退回「讲解」；脚本模式下同样执行。
 */
import type { TutorContext, TutorRef } from '../types';

export interface PeerGuardResult {
  ok: boolean;
  violations: Array<
    | 'no-ref'
    | 'address-unknown'
    | 'kind-mismatch'
    | 'role-mismatch'
    | 'timer-mismatch'
    | 'answer-leak'
    | 'assertive-wrong'
  >;
  rewritten?: string;
}

/** 讲解句式：出现即视为泄题 */
const LEAK_PATTERNS: RegExp[] = [
  /正确答案/,
  /因为.{0,24}所以/,
  /正确的?(做法|答案|说法|理解)/,
  /其实(应该|就是)/,
  /原理是/,
  /也就是说/,
  /这就(说明|意味着)/,
  /你应该/,
  /记住/,
];

function allAddresses(context: TutorContext): Set<string> {
  const set = new Set<string>(context.project.variables.map((variable) => variable.address.toUpperCase()));
  context.project.rungs.forEach((rung) => {
    rung.elements.forEach((element) => {
      if (element.address) set.add(element.address.toUpperCase());
    });
  });
  return set;
}

function isQuestion(text: string): boolean {
  return /[？?]/.test(text);
}

function safeRewrite(context: TutorContext): string {
  const rungIndex = context.focus.rungIndex ?? context.refs.find((ref) => ref.rungIndex)?.rungIndex ?? 1;
  const address =
    context.focus.address ??
    context.addresses[0] ??
    context.project.rungs.find((rung) => rung.order === rungIndex)?.elements[0]?.address;
  if (address) {
    return `我没跟上：L${rungIndex} 里的 ${address} 到底起什么作用？你能换个说法再讲一遍吗？`;
  }
  return `我没跟上 L${rungIndex} 这条梯级，你能换个说法再讲一遍吗？`;
}

export function guardPeerTurn(draft: string, context: TutorContext): PeerGuardResult {
  const text = draft.trim();
  const violations: PeerGuardResult['violations'] = [];
  const normalized = text.replace(/\s+/g, '');
  const known = allAddresses(context);

  const addresses = text.toUpperCase().match(/[XYMT]\d{1,3}/g) ?? [];
  if (addresses.length === 0 && !/L\d+/.test(text)) violations.push('no-ref');

  const unknown = addresses.filter((address) => !known.has(address));
  if (unknown.length > 0) violations.push('address-unknown');

  const kindChecks: Array<{ pattern: RegExp; kind: 'NO' | 'NC' }> = [
    { pattern: /([XYMT]\d{1,3})(的)?常开/g, kind: 'NO' },
    { pattern: /([XYMT]\d{1,3})(的)?常闭/g, kind: 'NC' },
  ];
  kindChecks.forEach(({ pattern, kind }) => {
    const matches = normalized.toUpperCase().matchAll(pattern);
    for (const match of matches) {
      const address = match[1];
      const kinds = context.project.rungs.flatMap((rung) =>
        rung.elements.filter((element) => element.address.toUpperCase() === address).map((element) => element.kind),
      );
      if (kinds.length > 0 && !kinds.includes(kind)) violations.push('kind-mismatch');
    }
  });

  // 角色断言：「X1 是停止按钮」这类说法必须与变量名一致
  const roleChecks: Array<{ pattern: RegExp; name: RegExp }> = [
    { pattern: /([XYMT]\d{1,3})(是|为)(停止|急停)(按钮|键)?/g, name: /停止|急停|stop/i },
    { pattern: /([XYMT]\d{1,3})(是|为)(启动|正转|反转)(按钮|键)?/g, name: /启动|正转|反转|start/i },
  ];
  roleChecks.forEach(({ pattern, name }) => {
    const matches = normalized.toUpperCase().matchAll(pattern);
    for (const match of matches) {
      const address = match[1];
      const variable = context.project.variables.find((item) => item.address.toUpperCase() === address);
      if (variable && !name.test(variable.name)) violations.push('role-mismatch');
    }
  });

  const timers = context.project.rungs.flatMap((rung) =>
    rung.elements.filter((element) => element.kind === 'TON'),
  );
  timers.forEach((timer) => {
    const pattern = new RegExp(`${timer.address}[^0-9]{0,6}(\\d+(?:\\.\\d+)?)秒`);
    const match = pattern.exec(normalized);
    if (match) {
      const claimed = Number(match[1]);
      const actual = (timer.presetMs ?? 0) / 1000;
      if (Number.isFinite(claimed) && Math.abs(claimed - actual) > 0.001) violations.push('timer-mismatch');
    }
  });

  if (LEAK_PATTERNS.some((pattern) => pattern.test(text))) violations.push('answer-leak');

  const isAssertive =
    !isQuestion(text) &&
    /(会|不会|就是|说明|意味着|表示)/.test(text) &&
    /[。！!]$/.test(text);
  if (isAssertive) violations.push('assertive-wrong');

  const unique = Array.from(new Set(violations));
  return {
    ok: unique.length === 0,
    violations: unique,
    rewritten: unique.length > 0 ? safeRewrite(context) : undefined,
  };
}

/** 追问依据 chip 的中文标签 */
export function describeRef(ref: TutorRef): string {
  if (ref.kind === 'rung' && ref.rungIndex) return `L${ref.rungIndex}`;
  if (ref.kind === 'timer' && ref.address) {
    const seconds = ref.presetMs ? ` · ${ref.presetMs / 1000}s` : '';
    return `${ref.address}${seconds}`;
  }
  if (ref.address && ref.rungIndex) return `L${ref.rungIndex} · ${ref.address}`;
  return ref.address ?? 'L?';
}
