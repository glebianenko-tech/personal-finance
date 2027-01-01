import {invalid,type Mention} from './contract'

export type Token = {word:string; span:Mention; quoted:boolean; used:boolean}
export function normalize(raw:string) {
  return raw.toLowerCase().replaceAll('ё','е')
}

// Keep indices in the original UTF-16 string. A quoted span is one opaque token.
export function tokenize(input:string) {
  if (input.length>1000) invalid('input_too_long')
  if (/[\p{Cf}\p{Cs}\u0000-\u0008\u000b-\u001f\u007f-\u009f]/u.test(input)) invalid('invalid_character')
  if (!input.trim()) invalid('empty_input')
  const tokens:Token[]=[]
  const scanner=/«[^«»"]*»|"[^«»"]*"|[«»"?€₽$£¥]|[^\s«»"?€₽$£¥]+/gu
  for (const match of input.matchAll(scanner)) {
    const raw=match[0]
    const quoted=/^[«"]/.test(raw)
    if (raw==='»' || (quoted && raw.length===1)) invalid('invalid_quoted_field')
    // Keep an attached decimal separator until the number or date is validated.
    const numericTail=/\d[.,]$/.test(raw)
    const text=quoted ? raw.slice(1,-1) : numericTail ? raw : raw.replace(/[,;!:.]$/,'')
    if (quoted && !text.trim()) invalid('invalid_quoted_field')
    if (!text) continue
    const start=match.index+(quoted?1:0)
    tokens.push({span:{text,start,end:start+text.length},word:quoted?'':normalize(text),quoted,used:false})
    if (tokens.length>128) invalid('too_many_tokens')
  }
  return tokens
}
export function take(tokens:Token[],start:number,count=1) {
  for(let i=start;i<start+count;i++) tokens[i]!.used=true
}
