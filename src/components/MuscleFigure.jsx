import { useId } from 'react'
import './muscle-figure.css'

// Original schematic. Coordinates describe the viewer's right half, with
// x = 0 on the midline. Left and right represent one combined muscle group.
const silhouette = `M0 53 H15 Q13 68 21 72 L39 80
  C58 81 68 93 68 113 Q67 120 71 129 Q76 141 76 155 L80 168
  C89 179 92 191 95 208 L103 236 Q105 241 109 246
  Q112 249 113 254 L118 265 Q119 271 115 268 L108 259
  L114 280 Q114 286 111 282 L107 267 L109 286 Q108 290 105 287
  L103 268 L102 285 Q100 289 99 285 L98 267 L96 279 Q93 282 93 277
  L93 258 Q93 250 89 243 L76 215 Q63 195 61 178 L60 173
  Q51 160 48 146 L44 132 Q42 148 36 164 Q29 187 33 202
  Q40 219 43 238 C48 273 46 296 41 321 Q38 341 39 348
  Q41 359 39 368 C39 379 45 391 42 413 L37 446 Q34 466 38 477
  L38 484 L53 499 Q59 509 50 510 L28 505 Q19 503 20 494
  L23 476 Q25 461 20 440 C17 425 10 410 14 391 Q18 375 13 362
  Q10 355 11 342 C11 330 5 314 3 297 Q1 276 0 261`

const head = `M0 6 C17 6 23 17 22 35 Q26 32 25 40 Q24 49 20 48
  L18 55 Q16 59 8 64 Q5 66 0 66 Q-5 66 -8 64 Q-16 59 -18 55
  L-20 48 Q-24 49 -25 40 Q-26 32 -22 35 C-23 17 -17 6 0 6Z`

const front = {
  上斜方肌: ['M17 71 Q25 76 40 81 Q28 81 23 85Z'],
  三角肌中束: ['M46 82 Q69 86 66 119 Q61 103 46 82Z'],
  三角肌前束: ['M29 86 Q42 77 50 89 Q61 102 64 124 Q51 118 45 106 Q40 94 29 86Z'],
  胸大肌: [
    'M2 95 Q11 90 25 88 C37 88 42 101 48 113 Q43 115 41 125 C34 142 16 145 3 137 C0 131 1 105 2 95Z',
  ],
  肱二头肌: ['M49 117 C61 121 68 133 67 148 Q66 158 69 165 C55 164 46 140 49 117Z'],
  肱肌: ['M64 124 Q76 135 75 157 L78 166 L71 173 L69 154 Q69 135 64 124Z'],
  前臂: [
    'M78 167 C90 181 92 197 95 215 L103 237 L98 239 Q86 209 77 194 Q71 183 78 167Z',
    'M62 172 Q66 167 72 176 Q71 187 77 198 Q87 216 95 239 L90 241 C81 222 64 199 62 172Z',
  ],
  腹直肌: [
    'M2 141 Q10 145 18 144 L17 158 Q11 156 2 158Z',
    'M2 161 Q10 158 17 161 L16 175 Q10 173 2 175Z',
    'M2 178 Q10 175 16 178 L16 192 Q11 189 2 192Z',
    'M2 195 Q10 192 17 195 C17 210 14 222 4 238 L2 239Z',
  ],
  腹斜肌: [
    'M21 143 Q32 140 41 129 L37 150 Q29 153 20 161Z',
    'M20 164 Q28 157 36 153 C31 168 28 186 31 201 Q26 195 17 190Z',
    'M18 194 Q28 198 32 205 Q21 214 13 224 Q18 207 18 194Z',
  ],
  髋外展肌群: ['M34 209 Q45 238 44 265 Q32 246 29 221Z'],
  髋内收肌群: ['M4 250 Q11 240 23 232 Q20 272 5 303 Q2 269 4 250Z'],
  股四头肌: [
    'M27 226 C40 251 36 296 27 334 C14 314 20 265 27 226Z',
    'M37 256 C49 278 43 312 37 337 Q34 348 28 345 Q38 309 37 256Z',
    'M16 278 C13 313 26 325 23 343 Q18 356 13 342 Q10 332 6 307Z',
  ],
  小腿肌群: [
    'M17 371 Q12 392 15 408 Q17 421 23 438 Q19 404 21 380Z',
    'M35 369 Q47 397 36 434 L33 466 L29 462 Q34 421 30 390Z',
  ],
}

const back = {
  上斜方肌: ['M3 63 L15 61 Q15 76 41 82 Q19 87 2 107Z'],
  三角肌中束: ['M44 82 Q65 85 66 115 Q58 95 35 88Z'],
  三角肌后束: ['M30 90 Q58 93 65 121 Q53 111 41 108Z'],
  中下斜方肌: ['M2 111 Q9 101 22 92 Q20 115 13 133 Q7 143 2 158Z'],
  菱形肌: ['M25 91 Q35 99 40 111 Q38 120 15 136 Q23 112 25 91Z'],
  背阔肌: ['M14 140 Q38 124 42 112 Q45 151 29 177 Q19 183 15 192 Q18 169 14 140Z'],
  竖脊肌: ['M11 146 C17 175 10 195 25 211 Q12 214 5 222 Q1 198 2 164Z'],
  肱三头肌: [
    'M47 112 Q60 117 61 136 L63 170 Q48 151 47 112Z',
    'M59 119 Q74 130 75 155 L77 166 L67 168 Q67 134 59 119Z',
  ],
  前臂: [
    'M78 171 Q90 182 94 211 L103 236 L98 238 L78 196Z',
    'M63 177 Q68 183 75 176 L76 196 L95 240 L90 242 Q66 201 63 177Z',
  ],
  臀中肌: ['M29 191 Q41 215 41 242 Q32 224 13 220 Q26 209 29 191Z'],
  臀大肌: ['M4 232 C11 216 34 224 42 244 Q45 266 31 270 C16 272 3 270 2 251 Q2 239 4 232Z'],
  髋内收肌群: ['M4 266 L14 271 L6 302Z'],
  腘绳肌: [
    'M17 272 L27 274 Q19 304 16 350 Q11 333 7 307Z',
    'M30 273 Q38 273 43 262 C47 286 39 321 36 349 Q31 333 25 317 Q22 300 30 273Z',
  ],
  小腿肌群: [
    'M19 366 Q12 392 15 410 Q17 425 26 427 Q31 395 19 366Z',
    'M34 365 C43 384 45 410 34 422 Q31 427 29 422 L26 387Z',
    'M18 425 Q28 435 38 424 L32 461 Q31 471 28 468Z',
  ],
}

const accents = {
  front: 'M16 65 L6 89 M3 92 Q30 84 41 82 M1 114 Q19 121 45 111 M20 165 L34 157 M20 172 L32 166 M2 240 L2 251 M9 230 L31 211 M16 350 Q25 345 34 351 Q31 368 24 367 Q18 365 16 350 M25 373 L26 448 M24 482 L35 478 M34 492 L41 504 M98 246 L107 243 M96 258 L106 263',
  back: 'M13 64 Q7 74 4 93 M18 144 Q30 139 40 129 M18 151 Q28 148 38 139 M6 220 L2 231 M11 232 Q26 231 38 247 M20 346 L22 365 M31 346 L26 368 M26 442 L28 480 M26 483 L37 484 M27 499 L47 504 M98 246 L107 243 M96 258 L106 263',
}

const halves = [undefined, 'scale(-1 1)']

export default function MuscleFigure({ side, areas, selected, onSelect }) {
  const id = useId().replace(/:/g, '')
  const isFront = side === 'front'
  const paths = Object.entries(isFront ? front : back)
  return (
    <svg className="muscle-figure" viewBox="-122 0 244 520" role="group" aria-label={isFront ? '正面肌群' : '背面肌群'}>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2=".75" y2="1">
          <stop stopColor="white" stopOpacity=".24" />
          <stop offset=".48" stopColor="white" stopOpacity="0" />
          <stop offset="1" stopColor="black" stopOpacity=".12" />
        </linearGradient>
      </defs>
      <g aria-hidden="true" className="muscle-figure__body">
        {halves.map((transform, index) => <path key={index} transform={transform} d={silhouette} />)}
        <path d={head}/>
      </g>
      {halves.map((transform, index) => (
        <g key={index} transform={transform} aria-hidden={index === 1 || undefined}>
          {paths.map(([name, pieces]) => {
            const area = areas[name]
            const state = area?.state ?? 'unknown'
            const label = name + '，' + (area?.label ?? '数据不足')
            // Both sides can be tapped. Only the first copy enters tab order.
            return (
              <g key={name} className="muscle-figure__area" data-state={state} data-muscle={name}
                 role="button" tabIndex={index === 0 ? 0 : undefined} aria-label={label}
                 aria-pressed={selected === name} onClick={event => onSelect(name, event.currentTarget)}
                 onKeyDown={event => {
                   if (event.key === 'Enter' || event.key === ' ') {
                     event.preventDefault()
                     if (!event.repeat) onSelect(name, event.currentTarget)
                   }
                 }}>
                <title>{label}</title>
                {pieces.map(path => <path key={path} d={path} />)}
              </g>
            )
          })}
        </g>
      ))}
      <g aria-hidden="true" className="muscle-figure__texture">
        <path d={head} fill={`url(#${id})`} />
        {halves.map((transform, index) => (
          <g key={index} transform={transform}>
            {paths.flatMap(([, pieces]) => pieces).map(path => <path key={path} fill={`url(#${id})`} d={path}/>)}
            <path className="muscle-figure__line" d={accents[side]}/>
          </g>
        ))}
      </g>
    </svg>
  )
}
