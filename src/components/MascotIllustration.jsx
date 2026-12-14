// 品牌 IP 插画：直接用 public/icons 下切好的 4 张透明 PNG。
// 小人是深色粗描边，深色卡片上会发闷，所以统一垫一块圆润的浅色底衬（浅色暖白 / 深色暖米）。

const SOURCES = {
  completed: './icons/mascot-completed.png',
  rest: './icons/mascot-rest.png',
  empty: './icons/mascot-empty.png',
  pr: './icons/mascot-pr.png',
}

/** mood：completed / rest / empty / pr；label 留空时按装饰图处理，不占读屏焦点。 */
export default function MascotIllustration({ mood, size = 96, label = '' }) {
  const source = SOURCES[mood]
  if (!source) return null
  return (
    <span className={`mascot mascot-${mood}`} style={{ '--mascot-size': `${size}px` }}>
      <img src={source} alt={label} draggable={false} />
    </span>
  )
}
