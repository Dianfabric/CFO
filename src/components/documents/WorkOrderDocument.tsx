'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * 작업의뢰서 — 외주 제작(쿠션·가방·커튼 등) 의뢰용 사양서 (대표 지시 2026-12-01)
 *
 * 기존 수기 양식(스캔본)을 디지털화:
 *  - 상단 띠: BRAND | STYLE NO. | 작업의뢰서 | 작업처 | 의뢰일 | DESIGNER
 *  - 도면/사진 섹션(앞면·뒷면 등) + 번호 핀 → 치수표로 연동 (수기 화살표 치수 대체)
 *  - 원단·자재 스와치(사진) + 사용 부위·수량 — 실물 부착 대체
 *  - 사양 항목(실 컬러 등), 요청사항, 전달 체크리스트
 * 전체 인라인 스타일(html2canvas 캡처용), 가로/세로 A4 모두 지원.
 * 작성 폼과 저장본 재현이 함께 사용.
 */

export type WorkOrderOrientation = 'landscape' | 'portrait'

export interface WorkOrderMarker {
  n: number
  /** 이미지 기준 % 좌표 */
  x: number
  y: number
}

/** 도면 위 치수선 — 이미지 기준 % 좌표 두 점 + 라벨 (스캔 양식의 빨간 화살표 치수) */
export interface WorkOrderDimLine {
  x1: number
  y1: number
  x2: number
  y2: number
  label: string
}

export interface WorkOrderSection {
  title: string
  imageUrl: string
  markers: WorkOrderMarker[]
  dimLines?: WorkOrderDimLine[]
  note: string
  /** 도면풍 변환 전 원본 (작성 중에만 사용 — 저장 시 제거) */
  rawUrl?: string
}

export interface WorkOrderDimension {
  /** 도면 핀 번호 (핀 없는 일반 치수는 null) */
  n: number | null
  part: string
  value: string
  note: string
}

export interface WorkOrderMaterial {
  name: string
  imageUrl: string
  part: string
  qty: string
  note: string
}

export interface WorkOrderSpec {
  label: string
  value: string
}

export interface WorkOrderCheck {
  label: string
  checked: boolean
}

export interface WorkOrderData {
  orientation: WorkOrderOrientation
  brand: string
  styleNo: string
  workshop: string
  requestDate: string
  dueDate: string
  designer: string
  quantity: string
  specs: WorkOrderSpec[]
  sections: WorkOrderSection[]
  dimensions: WorkOrderDimension[]
  materials: WorkOrderMaterial[]
  totalLabel: string
  notes: string
  checklist: WorkOrderCheck[]
}

const FONT_FAMILY = '"Malgun Gothic", "맑은 고딕", -apple-system, BlinkMacSystemFont, sans-serif'
const RED = '#d6452c' // 스캔본 치수 표기 색
const INK = '#1a1a1a'

export const PAGE_W = { landscape: 1123, portrait: 794 } as const
export const PAGE_H = { landscape: 794, portrait: 1123 } as const

const headCell: React.CSSProperties = {
  border: '1px solid #111',
  padding: '4px 8px',
  fontSize: 10,
  color: '#555',
  letterSpacing: 1,
  whiteSpace: 'nowrap',
  textAlign: 'center',
  verticalAlign: 'middle',
}

const headValue: React.CSSProperties = {
  border: '1px solid #111',
  padding: '4px 10px',
  fontSize: 13.5,
  fontWeight: 700,
  color: INK,
  textAlign: 'center',
  verticalAlign: 'middle',
}

/**
 * 치수선 오버레이 — px 좌표로 화살표 선 + 라벨 렌더 (html2canvas 호환: marker 미사용, 선분으로 화살촉)
 * boxW/boxH 는 이미지의 실제 표시 크기. 작성 폼과 문서 렌더 공용.
 */
export function DimOverlay({
  boxW,
  boxH,
  dimLines,
  onLabelClick,
}: {
  boxW: number
  boxH: number
  dimLines: WorkOrderDimLine[]
  onLabelClick?: (idx: number) => void
}) {
  if (!boxW || !boxH || dimLines.length === 0) return null
  const AR = 7 // 화살촉 길이(px)
  const lines = dimLines.map((d) => {
    const x1 = (d.x1 / 100) * boxW
    const y1 = (d.y1 / 100) * boxH
    const x2 = (d.x2 / 100) * boxW
    const y2 = (d.y2 / 100) * boxH
    const ang = Math.atan2(y2 - y1, x2 - x1)
    const head = (x: number, y: number, dir: number) => [
      { x2: x + AR * Math.cos(dir + 0.45), y2: y + AR * Math.sin(dir + 0.45) },
      { x2: x + AR * Math.cos(dir - 0.45), y2: y + AR * Math.sin(dir - 0.45) },
    ]
    return {
      x1, y1, x2, y2,
      heads: [...head(x1, y1, ang).map((h) => ({ x1, y1, ...h })), ...head(x2, y2, ang + Math.PI).map((h) => ({ x1: x2, y1: y2, ...h }))],
      mx: (x1 + x2) / 2,
      my: (y1 + y2) / 2,
      label: d.label,
    }
  })
  return (
    <>
      <svg
        width={boxW}
        height={boxH}
        style={{ position: 'absolute', left: 0, top: 0, pointerEvents: 'none', zIndex: 4 }}
      >
        {lines.map((l, i) => (
          <g key={i} stroke={RED} strokeWidth={1.6} strokeLinecap="round">
            <line x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} />
            {l.heads.map((h, j) => (
              <line key={j} x1={h.x1} y1={h.y1} x2={h.x2} y2={h.y2} />
            ))}
          </g>
        ))}
      </svg>
      {lines.map((l, i) => (
        <span
          key={i}
          onClick={onLabelClick ? (e) => { e.stopPropagation(); onLabelClick(i) } : undefined}
          style={{
            position: 'absolute',
            left: l.mx,
            top: l.my,
            transform: 'translate(-50%, -50%)',
            background: 'rgba(255,255,255,0.92)',
            color: RED,
            fontSize: 11,
            fontWeight: 700,
            lineHeight: 1.2,
            padding: '0 3px',
            whiteSpace: 'nowrap',
            zIndex: 6,
            fontFamily: FONT_FAMILY,
            cursor: onLabelClick ? 'pointer' : undefined,
          }}
          title={onLabelClick ? '클릭하여 삭제' : undefined}
        >
          {l.label}
        </span>
      ))}
    </>
  )
}

/** 표시 크기를 측정해 핀·치수선 오버레이를 얹은 도면 이미지 (문서 렌더용, 비인터랙티브) */
function SectionImage({ sec, maxH }: { sec: WorkOrderSection; maxH: number }) {
  const imgRef = useRef<HTMLImageElement>(null)
  const [box, setBox] = useState({ w: 0, h: 0 })
  const measure = useCallback(() => {
    const el = imgRef.current
    if (el && el.offsetWidth) setBox({ w: el.offsetWidth, h: el.offsetHeight })
  }, [])
  useEffect(() => {
    measure()
    const el = imgRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [measure, sec.imageUrl])
  return (
    <div style={{ position: 'relative', display: 'inline-block', maxWidth: '100%', border: '1px solid #e2e2e2' }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        ref={imgRef}
        src={sec.imageUrl}
        alt={sec.title}
        onLoad={measure}
        style={{ display: 'block', maxWidth: '100%', maxHeight: maxH, objectFit: 'contain' }}
      />
      <DimOverlay boxW={box.w} boxH={box.h} dimLines={sec.dimLines ?? []} />
      {sec.markers.map((m) => (
        <span
          key={m.n}
          style={{ position: 'absolute', left: `${m.x}%`, top: `${m.y}%`, transform: 'translate(-50%, -50%)', zIndex: 5 }}
        >
          <Pin n={m.n} />
        </span>
      ))}
    </div>
  )
}

export function Pin({ n, size = 18 }: { n: number; size?: number }) {
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: size,
        height: size,
        borderRadius: '50%',
        background: RED,
        color: '#fff',
        fontSize: size * 0.58,
        fontWeight: 700,
        lineHeight: 1,
        fontFamily: FONT_FAMILY,
      }}
    >
      {n}
    </span>
  )
}

interface Props {
  data: WorkOrderData
  documentNumber: string
  company?: { name?: string; phone?: string; email?: string }
  /** 작성 폼에서만: 섹션 이미지는 폼 쪽 인터랙티브 편집기로 보여주므로 여기선 그대로 렌더 */
}

export default function WorkOrderDocument({ data, documentNumber, company }: Props) {
  const W = PAGE_W[data.orientation]
  const H = PAGE_H[data.orientation]
  const isLand = data.orientation === 'landscape'

  const sections = data.sections.filter((s) => s.imageUrl || s.title.trim())
  const dims = data.dimensions.filter((d) => d.part.trim() || d.value.trim())
  const mats = data.materials.filter((m) => m.name.trim() || m.imageUrl)
  const specs = data.specs.filter((s) => s.label.trim() || s.value.trim())
  const checks = data.checklist.filter((c) => c.label.trim())

  const sectionCols = isLand ? Math.min(Math.max(sections.length, 1), 2) : 1
  const imgMaxH = isLand ? 330 : 300

  return (
    <div
      id="document-print-area"
      className="document-paper"
      style={{
        width: W,
        minHeight: H,
        boxSizing: 'border-box',
        background: '#fff',
        color: INK,
        fontFamily: FONT_FAMILY,
        padding: 26,
        fontSize: 12,
        letterSpacing: '-0.01em',
        WebkitFontSmoothing: 'antialiased',
      }}
    >
      <div style={{ border: '1.5px solid #111', padding: 18, minHeight: H - 52, boxSizing: 'border-box', display: 'flex', flexDirection: 'column' }}>
        {/* ===== 상단 띠 ===== */}
        <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
          <tbody>
            <tr>
              <td style={{ ...headCell, width: '7%' }}>BRAND</td>
              <td style={{ ...headValue, width: '11%' }}>{data.brand || '디안'}</td>
              <td style={{ ...headCell, width: '8%' }}>STYLE NO.</td>
              <td style={{ ...headValue, width: '15%' }}>{data.styleNo}</td>
              <td style={{ border: '1px solid #111', padding: '6px 4px', textAlign: 'center', verticalAlign: 'middle', width: '25%' }}>
                <span style={{ fontSize: isLand ? 21 : 16, fontWeight: 700, letterSpacing: isLand ? 10 : 4, color: INK, whiteSpace: 'nowrap' }}>
                  작 업 의 뢰 서
                </span>
              </td>
              <td style={{ ...headCell, width: '7%' }}>작업처</td>
              <td style={{ ...headValue, width: '12%' }}>{data.workshop}</td>
              <td style={{ ...headCell, width: '6%' }}>의뢰일</td>
              <td style={{ ...headValue, width: '9%', fontSize: 12 }}>{data.requestDate}</td>
            </tr>
          </tbody>
        </table>
        {/* 2단 띠 — 납기·수량·담당·문서번호 (수기 양식에 없던 누락 방지 줄) */}
        <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed', marginTop: -1 }}>
          <tbody>
            <tr>
              <td style={{ ...headCell, width: '7%' }}>납기일</td>
              <td style={{ ...headValue, width: '14%', fontSize: 12, color: data.dueDate ? RED : '#bbb' }}>{data.dueDate || '미정'}</td>
              <td style={{ ...headCell, width: '7%' }}>수량</td>
              <td style={{ ...headValue, width: '14%', fontSize: 12 }}>{data.quantity}</td>
              <td style={{ ...headCell, width: '8%' }}>DESIGNER</td>
              <td style={{ ...headValue, width: '14%', fontSize: 12 }}>{data.designer}</td>
              <td style={{ ...headCell, width: '8%' }}>문서번호</td>
              <td style={{ ...headValue, fontSize: 11.5, letterSpacing: 1 }}>{documentNumber}</td>
            </tr>
          </tbody>
        </table>

        {/* ===== 사양 한 줄 (실 컬러 등) ===== */}
        {specs.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 22px', padding: '10px 2px 2px 2px' }}>
            {specs.map((s, i) => (
              <span key={i} style={{ fontSize: 12.5, fontWeight: 700, color: RED }}>
                ✱ {s.label}
                {s.value ? ` : ${s.value}` : ''}
              </span>
            ))}
          </div>
        )}

        {/* ===== 도면/사진 섹션 ===== */}
        {sections.length > 0 && (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: `repeat(${sectionCols}, 1fr)`,
              gap: 14,
              marginTop: 10,
            }}
          >
            {sections.map((sec, si) => (
              <div key={si}>
                <div style={{ fontSize: 13, fontWeight: 700, color: INK, marginBottom: 5 }}>✱ {sec.title || `도면 ${si + 1}`}</div>
                {sec.imageUrl && <SectionImage sec={sec} maxH={imgMaxH} />}
                {sec.note && (
                  <div style={{ fontSize: 11.5, color: '#555', marginTop: 4, whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>{sec.note}</div>
                )}
              </div>
            ))}
          </div>
        )}

        {/* ===== 치수표 + 자재 (가로는 나란히) ===== */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: isLand && dims.length > 0 && mats.length > 0 ? '5fr 6fr' : '1fr',
            gap: 16,
            marginTop: 14,
          }}
        >
          {dims.length > 0 && (
            <div>
              <div style={{ fontSize: 12.5, fontWeight: 700, letterSpacing: 2, color: INK, marginBottom: 5 }}>
                치 수 <span style={{ fontWeight: 400, fontSize: 10.5, color: '#888', letterSpacing: 0 }}>— 번호는 도면의 핀 위치</span>
              </div>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr>
                    {['NO', '부위 / 항목', '치수', '비고'].map((h, i) => (
                      <th
                        key={h}
                        style={{
                          border: '1px solid #c9cdd4',
                          background: '#f4f5f7',
                          padding: '4px 6px',
                          fontSize: 10.5,
                          fontWeight: 700,
                          color: '#1a1a2e',
                          width: i === 0 ? 34 : i === 2 ? 90 : undefined,
                        }}
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {dims.map((d, i) => (
                    <tr key={i}>
                      <td style={{ border: '1px solid #d9dde3', padding: '3px 4px', textAlign: 'center' }}>
                        {d.n != null ? <Pin n={d.n} size={16} /> : <span style={{ color: '#bbb' }}>–</span>}
                      </td>
                      <td style={{ border: '1px solid #d9dde3', padding: '3px 8px', fontSize: 11.5 }}>{d.part}</td>
                      <td style={{ border: '1px solid #d9dde3', padding: '3px 8px', fontSize: 12, fontWeight: 700, color: RED, textAlign: 'center', whiteSpace: 'nowrap' }}>
                        {d.value}
                      </td>
                      <td style={{ border: '1px solid #d9dde3', padding: '3px 8px', fontSize: 10.5, color: '#555' }}>{d.note}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {mats.length > 0 && (
            <div>
              <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 5 }}>
                <span style={{ fontSize: 12.5, fontWeight: 700, letterSpacing: 2, color: INK }}>
                  원 단 · 자 재 <span style={{ fontWeight: 400, fontSize: 10.5, color: '#888', letterSpacing: 0 }}>— 스와치 사진 첨부</span>
                </span>
                {data.totalLabel && <span style={{ fontSize: 12, fontWeight: 700, color: RED }}>총 {data.totalLabel}</span>}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: `repeat(${isLand ? 3 : 2}, 1fr)`, gap: 8 }}>
                {mats.map((m, i) => (
                  <div key={i} style={{ border: '1px solid #d9dde3', padding: 6 }}>
                    {m.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={m.imageUrl} alt={m.name} style={{ display: 'block', width: '100%', height: 54, objectFit: 'cover' }} />
                    ) : (
                      <div style={{ width: '100%', height: 54, background: '#f4f5f7', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 10, color: '#aaa' }}>
                        실물 부착
                      </div>
                    )}
                    <div style={{ fontSize: 11.5, fontWeight: 700, marginTop: 4, color: INK }}>
                      ✱ {m.name}
                      {m.qty && <span style={{ color: RED, marginLeft: 6 }}>({m.qty})</span>}
                    </div>
                    {(m.part || m.note) && (
                      <div style={{ fontSize: 10, color: '#666', marginTop: 2 }}>
                        {m.part}
                        {m.part && m.note ? ' · ' : ''}
                        {m.note}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* ===== 요청·주의사항 ===== */}
        {data.notes.trim() && (
          <div style={{ marginTop: 14, border: '1px solid #111' }}>
            <div style={{ padding: '4px 10px', fontSize: 11, fontWeight: 700, letterSpacing: 3, background: '#f4f5f7', borderBottom: '1px solid #c9cdd4', color: '#1a1a2e' }}>
              요청 · 주의사항
            </div>
            <div style={{ padding: '8px 12px', fontSize: 12, lineHeight: 1.8, whiteSpace: 'pre-wrap' }}>{data.notes}</div>
          </div>
        )}

        <div style={{ flex: 1 }} />

        {/* ===== 전달 체크리스트 ===== */}
        {checks.length > 0 && (
          <div style={{ marginTop: 14, borderTop: '1px dashed #bbb', paddingTop: 8 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 16px' }}>
              <span style={{ fontSize: 10, color: '#888', fontWeight: 700, letterSpacing: 1 }}>전달 확인</span>
              {checks.map((c, i) => (
                <span key={i} style={{ fontSize: 10.5, color: c.checked ? '#333' : '#b9480f', fontWeight: c.checked ? 400 : 700 }}>
                  {c.checked ? '☑' : '☐'} {c.label}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* ===== 푸터 ===== */}
        <div style={{ marginTop: 8, display: 'flex', justifyContent: 'space-between', fontSize: 9.5, color: '#999', letterSpacing: 0.5 }}>
          <span>
            {company?.name || '디안'}
            {company?.phone ? ` · TEL ${company.phone}` : ''}
            {company?.email ? ` · ${company.email}` : ''}
          </span>
          <span>{documentNumber}</span>
        </div>
      </div>
    </div>
  )
}
