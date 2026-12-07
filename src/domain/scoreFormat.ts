/** 요약 표시만 축약하며 계산값·정렬·JSON 원본에는 적용하지 않는다. */
export function formatScore(value:number):string {
 if(!Number.isFinite(value))return '—';
 const magnitude=Math.abs(value),divisor=magnitude>=1e6?1e6:magnitude>=1e3?1e3:1;
 return (value/divisor).toLocaleString('ko-KR',{maximumFractionDigits:2})+(divisor===1e6?'M':divisor===1e3?'k':'');
}
