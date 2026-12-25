const BARS = 72
/** Which bars are yellow: the one moment that is worth keeping. */
const [FROM, TO] = [43, 50]

/** Always the same picture: speech comes in groups, with short pauses between them. */
const tall = (i: number): number => {
  const group = Math.abs(Math.sin(i * 0.21 + 0.4)) ** 0.7
  const inside = 0.55 + 0.45 * Math.abs(Math.sin(i * 1.7) * Math.cos(i * 0.63))
  return Math.max(0.05, group * inside)
}

export function Wave() {
  return (
    <div className="wave" aria-hidden="true">
      {Array.from({ length: BARS }, (_, i) => <i key={i} className={i >= FROM && i < TO ? 'kept' : undefined} style={{ height: `${tall(i) * 100}%`, animationDelay: `${i * 8}ms` }} />)}
    </div>
  )
}
