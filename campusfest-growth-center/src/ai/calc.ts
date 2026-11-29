// Safe arithmetic evaluator for the copilot (no eval). Supports + - * / ^ %, parentheses, unary minus,
// and functions: min, max, round(x[,digits]), abs, sqrt, pow, ceil, floor.
const FUNCS: Record<string, (...a: number[]) => number> = {
  min: Math.min, max: Math.max, abs: Math.abs, sqrt: Math.sqrt, pow: Math.pow, ceil: Math.ceil, floor: Math.floor,
  round: (x: number, d = 0) => { const f = 10 ** d; return Math.round(x * f) / f },
}

export function calculate(expr: string): number {
  const s = expr.replace(/,(?=\d{3}\b)/g, '').replace(/₹|inr/gi, '')
  let i = 0
  const peek = () => { while (s[i] === ' ') i++; return s[i] }
  const eat = (c: string) => { if (peek() === c) { i++; return true } return false }
  function primary(): number {
    const c = peek()
    if (c === '(') { i++; const v = expr0(); if (!eat(')')) throw new Error('Missing )'); return v }
    if (c === '-') { i++; return -primary() }
    if (c === '+') { i++; return primary() }
    const num = s.slice(i).match(/^\d*\.?\d+(e[+-]?\d+)?/i)
    if (num) { i += num[0].length; let v = parseFloat(num[0]); if (eat('%')) v /= 100; return v }
    const id = s.slice(i).match(/^[a-z]+/i)
    if (id && FUNCS[id[0].toLowerCase()]) {
      i += id[0].length
      if (!eat('(')) throw new Error(`Expected ( after ${id[0]}`)
      const args: number[] = [expr0()]
      while (eat(',')) args.push(expr0())
      if (!eat(')')) throw new Error('Missing )')
      return FUNCS[id[0].toLowerCase()](...args)
    }
    throw new Error(`Unexpected token at "${s.slice(i, i + 10)}"`)
  }
  function power(): number { const b = primary(); return eat('^') ? Math.pow(b, power()) : b }
  function term(): number {
    let v = power()
    for (;;) { if (eat('*')) v *= power(); else if (eat('/')) { const d = power(); if (d === 0) throw new Error('Division by zero'); v /= d } else return v }
  }
  function expr0(): number {
    let v = term()
    for (;;) { if (eat('+')) v += term(); else if (eat('-')) v -= term(); else return v }
  }
  const v = expr0()
  if (peek() !== undefined) throw new Error(`Unexpected "${s.slice(i)}"`)
  if (!isFinite(v)) throw new Error('Result is not a finite number')
  return v
}
