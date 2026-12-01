'use client'

/**
 * 작업의뢰서 작성 (대표 지시 2026-12-01)
 *
 * 외주 제작(쿠션·가방·커튼 등) 의뢰용 — 수기 작업의뢰서(스캔 양식)를 디지털화.
 *  - 도면/사진 업로드 후 이미지를 클릭하면 번호 핀이 찍히고 치수표에 행이 자동 추가됨
 *  - 원단·자재는 스와치 사진 + 사용 부위·수량 (실물 부착 대체, 오프라인 출력 시에도 그대로)
 *  - 사양(실 컬러 등) 프리셋, 요청사항, 전달 체크리스트로 누락 방지
 *  - 가로/세로 A4 모두 지원, JPG·PDF·이미지 복사·발행(DB+드라이브) 동일 경로
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  ArrowLeft,
  Check,
  CloudUpload,
  Copy,
  FileDown,
  History,
  Image as ImageIcon,
  ImagePlus,
  Loader2,
  Plus,
  RotateCcw,
  Save,
  Scissors,
  X,
} from 'lucide-react'
import ClientCombobox, { ClientOption } from '@/components/documents/ClientCombobox'
import DocumentHistoryDialog from '@/components/documents/DocumentHistoryDialog'
import WorkOrderDocument, {
  DimOverlay,
  Pin,
  WorkOrderCheck,
  WorkOrderData,
  WorkOrderDimension,
  WorkOrderDimLine,
  WorkOrderMaterial,
  WorkOrderOrientation,
  WorkOrderSection,
  WorkOrderSpec,
} from '@/components/documents/WorkOrderDocument'
import { downloadPDF, downloadJPG, getCanvasBlob, getPDFBlob, copyImageToClipboard } from '@/lib/document-export'
import { copyToClipboard } from '@/lib/document-text'
import { useGoogleDrive } from '@/hooks/useGoogleDrive'
import { getOrCreateFolder, uploadToDrive } from '@/lib/google-drive'
import { createClient as createSupabaseClient } from '@/lib/supabase/client'

const ROOT_FOLDER_ID = process.env.NEXT_PUBLIC_GOOGLE_DRIVE_ROOT_FOLDER_ID ?? ''
const DOC_TYPE = 'WORK_ORDER'

const SECTION_PRESETS = ['앞면', '뒷면', '앞면 안쪽', '뒷면 안쪽', '옆면', '바닥', '상세', '라벨 위치']
const SPEC_PRESETS = ['실 컬러', '라벨', '봉제 방식', '스티치', '지퍼/부자재', '안감', '원단 방향', '포장']
const DEFAULT_CHECKLIST: WorkOrderCheck[] = [
  { label: '치수 기입', checked: false },
  { label: '원단·스와치 지정', checked: false },
  { label: '실 컬러', checked: false },
  { label: '라벨(원산지·브랜드)', checked: false },
  { label: '봉제·마감 사양', checked: false },
  { label: '수량', checked: false },
  { label: '납기', checked: false },
  { label: '샘플 선행 여부', checked: false },
]

const EMPTY_SECTION: WorkOrderSection = { title: '', imageUrl: '', markers: [], note: '' }
const EMPTY_MATERIAL: WorkOrderMaterial = { name: '', imageUrl: '', part: '', qty: '', note: '' }

function todayDotted(): string {
  const d = new Date()
  return `${String(d.getFullYear()).slice(2)}.${d.getMonth() + 1}.${d.getDate()}`
}

function safeFilePart(value: string, fallback: string) {
  return (value || fallback).replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, '').trim() || fallback
}

/**
 * 손그림 사진 → 도면풍 변환 (문서 스캐너 방식).
 * 책상 등 배경과 함께 찍힌 사진에서:
 *  1) 종이 검출 — 가장 큰 밝은 영역(Otsu)을 찾아 구멍(그린 선)을 메워 종이 마스크·범위 산출
 *  2) 배경 크롭 — 종이 바깥은 잘라내고 남은 모서리는 흰색 처리
 *  3) 국소 적응 임계값 — 주변 평균 대비 어두운 픽셀만 선으로 (조명·그림자 기울어도 동작)
 * 외부 서비스 없이 브라우저 캔버스만 사용 — 오프라인에서도 동작.
 */
async function sketchToDrawing(dataUrl: string): Promise<string> {
  const img = new Image()
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve()
    img.onerror = () => reject(new Error('이미지 로드 실패'))
    img.src = dataUrl
  })

  const luminanceOf = (d: Uint8ClampedArray, i: number) =>
    0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]

  // ── 1) 저해상 분석: 종이(가장 큰 밝은 덩어리) 찾기 ───────────────
  const AW = 480
  const aScale = Math.min(1, AW / Math.max(img.naturalWidth, img.naturalHeight))
  const aw = Math.max(1, Math.round(img.naturalWidth * aScale))
  const ah = Math.max(1, Math.round(img.naturalHeight * aScale))
  const ac = document.createElement('canvas')
  ac.width = aw; ac.height = ah
  const actx = ac.getContext('2d')
  if (!actx) throw new Error('캔버스 생성 실패')
  actx.drawImage(img, 0, 0, aw, ah)
  const ad = actx.getImageData(0, 0, aw, ah).data
  const an = aw * ah
  const alum = new Uint8Array(an)
  const hist = new Array<number>(256).fill(0)
  for (let i = 0; i < an; i++) {
    const l = Math.round(luminanceOf(ad, i))
    alum[i] = l
    hist[l]++
  }
  // Otsu
  let sum = 0
  for (let t = 0; t < 256; t++) sum += t * hist[t]
  let sumB = 0, wB = 0, maxVar = 0, otsu = 127
  for (let t = 0; t < 256; t++) {
    wB += hist[t]
    if (wB === 0) continue
    const wF = an - wB
    if (wF === 0) break
    sumB += t * hist[t]
    const mB = sumB / wB
    const mF = (sum - sumB) / wF
    const v = wB * wF * (mB - mF) * (mB - mF)
    if (v > maxVar) { maxVar = v; otsu = t }
  }

  // 밝은 픽셀 중 가장 큰 연결 영역 = 종이 (BFS 라벨링)
  const bright = new Uint8Array(an)
  for (let i = 0; i < an; i++) bright[i] = alum[i] >= otsu ? 1 : 0
  const label = new Int32Array(an).fill(-1)
  let bestLabel = -1, bestSize = 0, nextLabel = 0
  const queue = new Int32Array(an)
  for (let s = 0; s < an; s++) {
    if (!bright[s] || label[s] !== -1) continue
    let head = 0, tail = 0, size = 0
    queue[tail++] = s
    label[s] = nextLabel
    while (head < tail) {
      const p = queue[head++]
      size++
      const px0 = p % aw, py0 = (p / aw) | 0
      if (px0 > 0 && bright[p - 1] && label[p - 1] === -1) { label[p - 1] = nextLabel; queue[tail++] = p - 1 }
      if (px0 < aw - 1 && bright[p + 1] && label[p + 1] === -1) { label[p + 1] = nextLabel; queue[tail++] = p + 1 }
      if (py0 > 0 && bright[p - aw] && label[p - aw] === -1) { label[p - aw] = nextLabel; queue[tail++] = p - aw }
      if (py0 < ah - 1 && bright[p + aw] && label[p + aw] === -1) { label[p + aw] = nextLabel; queue[tail++] = p + aw }
    }
    if (size > bestSize) { bestSize = size; bestLabel = nextLabel }
    nextLabel++
  }

  // 종이 마스크 (최대 영역) + 구멍 메움: 바깥에서 flood-fill 되지 않는 비종이 = 선 → 종이로 편입
  const paper = new Uint8Array(an)
  const usePaper = bestLabel >= 0 && bestSize >= an * 0.12 // 종이가 너무 작으면 전체 사용
  if (usePaper) {
    for (let i = 0; i < an; i++) paper[i] = label[i] === bestLabel ? 1 : 0
    const outside = new Uint8Array(an)
    let head = 0, tail = 0
    const pushIf = (p: number) => { if (!paper[p] && !outside[p]) { outside[p] = 1; queue[tail++] = p } }
    for (let x0 = 0; x0 < aw; x0++) { pushIf(x0); pushIf((ah - 1) * aw + x0) }
    for (let y0 = 0; y0 < ah; y0++) { pushIf(y0 * aw); pushIf(y0 * aw + aw - 1) }
    while (head < tail) {
      const p = queue[head++]
      const px0 = p % aw, py0 = (p / aw) | 0
      if (px0 > 0) pushIf(p - 1)
      if (px0 < aw - 1) pushIf(p + 1)
      if (py0 > 0) pushIf(p - aw)
      if (py0 < ah - 1) pushIf(p + aw)
    }
    for (let i = 0; i < an; i++) if (!paper[i] && !outside[i]) paper[i] = 1 // 구멍(그린 선) 메움
  } else {
    paper.fill(1)
  }

  // 종이 범위(bbox) + 소폭 여유
  let bx0 = aw, by0 = ah, bx1 = 0, by1 = 0
  for (let i = 0; i < an; i++) {
    if (!paper[i]) continue
    const x0 = i % aw, y0 = (i / aw) | 0
    if (x0 < bx0) bx0 = x0
    if (x0 > bx1) bx1 = x0
    if (y0 < by0) by0 = y0
    if (y0 > by1) by1 = y0
  }
  const mar = Math.round(Math.max(aw, ah) * 0.01)
  bx0 = Math.max(0, bx0 - mar); by0 = Math.max(0, by0 - mar)
  bx1 = Math.min(aw - 1, bx1 + mar); by1 = Math.min(ah - 1, by1 + mar)

  // ── 2) 종이 범위를 원본 해상도로 크롭 (최대 1600px) ───────────────
  const sx = Math.round(bx0 / aScale), sy = Math.round(by0 / aScale)
  const sw = Math.max(1, Math.round((bx1 - bx0 + 1) / aScale))
  const sh = Math.max(1, Math.round((by1 - by0 + 1) / aScale))
  const outScale = Math.min(1, 1600 / Math.max(sw, sh))
  const ow = Math.max(1, Math.round(sw * outScale))
  const oh = Math.max(1, Math.round(sh * outScale))
  const oc = document.createElement('canvas')
  oc.width = ow; oc.height = oh
  const octx = oc.getContext('2d')
  if (!octx) throw new Error('캔버스 생성 실패')
  octx.drawImage(img, sx, sy, sw, sh, 0, 0, ow, oh)
  const oim = octx.getImageData(0, 0, ow, oh)
  const od = oim.data
  const on = ow * oh
  const olum = new Float32Array(on)
  for (let i = 0; i < on; i++) olum[i] = luminanceOf(od, i)

  // 적분 영상 → 국소 평균 (그림자·조명 기울기 보정)
  const integ = new Float64Array((ow + 1) * (oh + 1))
  for (let y0 = 0; y0 < oh; y0++) {
    let row = 0
    for (let x0 = 0; x0 < ow; x0++) {
      row += olum[y0 * ow + x0]
      integ[(y0 + 1) * (ow + 1) + (x0 + 1)] = integ[y0 * (ow + 1) + (x0 + 1)] + row
    }
  }
  const win = Math.max(16, Math.round(Math.max(ow, oh) / 14))
  const C = 11      // 평균보다 이만큼 어두우면 선
  const soft = 9    // 안티앨리어싱 폭

  // ── 3) 종이 밖=흰색, 안=국소 적응 임계값 ─────────────────────────
  for (let y0 = 0; y0 < oh; y0++) {
    for (let x0 = 0; x0 < ow; x0++) {
      const i = y0 * ow + x0
      // 이 픽셀이 종이 마스크 안인지 (분석 좌표로 환산)
      const axp = Math.min(aw - 1, Math.max(0, Math.round((sx + x0 / outScale) * aScale)))
      const ayp = Math.min(ah - 1, Math.max(0, Math.round((sy + y0 / outScale) * aScale)))
      let v: number
      if (usePaper && !paper[ayp * aw + axp]) {
        v = 255 // 배경 → 흰색
      } else {
        const x1 = Math.max(0, x0 - win), x2 = Math.min(ow - 1, x0 + win)
        const y1 = Math.max(0, y0 - win), y2 = Math.min(oh - 1, y0 + win)
        const area = (x2 - x1 + 1) * (y2 - y1 + 1)
        const mean =
          (integ[(y2 + 1) * (ow + 1) + (x2 + 1)] - integ[y1 * (ow + 1) + (x2 + 1)] -
            integ[(y2 + 1) * (ow + 1) + x1] + integ[y1 * (ow + 1) + x1]) / area
        v = Math.max(0, Math.min(255, Math.round(((olum[i] - (mean - C)) / soft) * 255)))
      }
      od[i * 4] = v
      od[i * 4 + 1] = v
      od[i * 4 + 2] = v
      od[i * 4 + 3] = 255
    }
  }
  octx.putImageData(oim, 0, 0)
  return oc.toDataURL('image/jpeg', 0.92)
}

/** 업로드 이미지 축소 → JPEG data URL */
async function resizeImage(file: File, maxDim: number): Promise<string> {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('캔버스 생성 실패')
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', 0.9)
}

/** data URL 사진을 자료 보관함 버킷에 올리고 공개 URL 반환 (결과보고서와 동일 경로) */
async function uploadPhoto(url: string, name: string): Promise<string> {
  if (!url.startsWith('data:')) return url
  const supabase = createSupabaseClient()
  if (!supabase) throw new Error('Supabase 환경변수 미설정 — 사진 업로드 불가')
  const blob = await (await fetch(url)).blob()
  const sign = await fetch(`/api/documents/media/upload-url?name=${encodeURIComponent(name)}`)
  const signJson = await sign.json()
  if (!sign.ok) throw new Error(signJson.error ?? '업로드 URL 발급 실패')
  const { error } = await supabase.storage
    .from('media-library')
    .uploadToSignedUrl(signJson.path as string, signJson.token as string, blob, { contentType: 'image/jpeg' })
  if (error) throw new Error(`사진 업로드 실패: ${error.message}`)
  return signJson.publicUrl as string
}

const DEFAULT_DATA: WorkOrderData = {
  orientation: 'landscape',
  brand: '디안',
  styleNo: '',
  workshop: '',
  requestDate: todayDotted(),
  dueDate: '',
  designer: '',
  quantity: '',
  specs: [{ label: '실 컬러', value: '' }],
  sections: [{ ...EMPTY_SECTION, title: '앞면' }],
  dimensions: [],
  materials: [],
  totalLabel: '',
  notes: '',
  checklist: DEFAULT_CHECKLIST.map((c) => ({ ...c })),
}

/** 작성 폼용 도면 이미지 — 클릭으로 핀/치수선 편집, 표시 크기를 재서 오버레이를 얹는다 */
function FormSectionImage({
  sec,
  onImageClick,
  onPinClick,
  onDimLabelClick,
  pendingDot,
}: {
  sec: WorkOrderSection
  onImageClick: (e: React.MouseEvent<HTMLImageElement>) => void
  onPinClick: (n: number) => void
  onDimLabelClick: (idx: number) => void
  pendingDot: { x: number; y: number } | null
}) {
  const imgRef = useRef<HTMLImageElement>(null)
  const [box, setBox] = useState({ w: 0, h: 0 })
  const measure = () => {
    const el = imgRef.current
    if (el && el.offsetWidth) setBox({ w: el.offsetWidth, h: el.offsetHeight })
  }
  useEffect(() => {
    measure()
    const el = imgRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sec.imageUrl])
  return (
    <div className="relative inline-block max-w-full border border-slate-200">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img ref={imgRef} src={sec.imageUrl} alt={sec.title} onLoad={measure}
        className="block max-w-full max-h-64 cursor-crosshair" onClick={onImageClick} />
      <DimOverlay boxW={box.w} boxH={box.h} dimLines={sec.dimLines ?? []} onLabelClick={onDimLabelClick} />
      {pendingDot && (
        <span className="absolute w-2 h-2 rounded-full bg-red-500 ring-2 ring-red-200 -translate-x-1/2 -translate-y-1/2 pointer-events-none"
          style={{ left: `${pendingDot.x}%`, top: `${pendingDot.y}%`, zIndex: 7 }} />
      )}
      {sec.markers.map((m) => (
        <button key={m.n} type="button" title={`핀 ${m.n} 삭제`}
          onClick={(e) => { e.stopPropagation(); onPinClick(m.n) }}
          className="absolute -translate-x-1/2 -translate-y-1/2 hover:scale-125 transition-transform"
          style={{ left: `${m.x}%`, top: `${m.y}%`, zIndex: 5 }}>
          <Pin n={m.n} />
        </button>
      ))}
    </div>
  )
}

export default function WorkOrderForm() {
  const router = useRouter()
  const sp = useSearchParams()
  const fromId = sp.get('from')

  const [clients, setClients] = useState<ClientOption[]>([])
  const [profile, setProfile] = useState<Record<string, string> | null>(null)
  const [docNumber, setDocNumber] = useState('')
  const [data, setData] = useState<WorkOrderData>({ ...DEFAULT_DATA })
  const [workshopClientId, setWorkshopClientId] = useState('')

  const [saving, setSaving] = useState(false)
  const [savePhase, setSavePhase] = useState<'' | 'photo' | 'db' | 'drive'>('')
  const [downloading, setDownloading] = useState<'' | 'pdf' | 'jpg'>('')
  const [historyOpen, setHistoryOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const [savedFlash, setSavedFlash] = useState(false)
  const [copyImgState, setCopyImgState] = useState<'idle' | 'copying' | 'done'>('idle')
  const [uploadingImg, setUploadingImg] = useState(false)
  const [annotateMode, setAnnotateMode] = useState<'pin' | 'dim'>('pin')
  const [pendingDim, setPendingDim] = useState<{ si: number; x: number; y: number } | null>(null)
  const [sketching, setSketching] = useState(false)
  const sectionFileRef = useRef<HTMLInputElement>(null)
  const materialFileRef = useRef<HTMLInputElement>(null)
  const sectionTargetRef = useRef(0)
  const materialTargetRef = useRef(0)

  const { getToken } = useGoogleDrive()

  useEffect(() => {
    fetch('/api/clients').then((r) => r.json()).then(setClients).catch(() => {})
    fetch('/api/company-profile').then((r) => r.json()).then(setProfile).catch(() => {})
    fetch('/api/documents/next-number')
      .then((r) => r.json()).then((j) => setDocNumber(j.documentNumber || '')).catch(() => {})
  }, [])

  // 수정 생성 (발행 이력에서 from=id)
  useEffect(() => {
    if (!fromId) return
    let cancelled = false
    fetch(`/api/documents/${fromId}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('Not found'))))
      .then((d) => {
        if (cancelled || !d) return
        if (d.type !== DOC_TYPE) {
          alert('작업의뢰서가 아닙니다.')
          return
        }
        let meta: Record<string, unknown> = {}
        let table: Record<string, unknown> = {}
        try { meta = d.metaJson ? JSON.parse(d.metaJson) : {} } catch {}
        try { table = d.tableJson ? JSON.parse(d.tableJson) : {} } catch {}
        setWorkshopClientId(d.recipientClientId || '')
        setData({
          orientation: meta.orientation === 'portrait' ? 'portrait' : 'landscape',
          brand: (meta.brand as string) || '디안',
          styleNo: (meta.styleNo as string) || '',
          workshop: d.recipientName || '',
          requestDate: (meta.requestDate as string) || todayDotted(),
          dueDate: (meta.dueDate as string) || '',
          designer: (meta.designer as string) || '',
          quantity: (meta.quantity as string) || '',
          specs: Array.isArray(meta.specs) ? (meta.specs as WorkOrderSpec[]) : [],
          sections: Array.isArray(table.sections) ? (table.sections as WorkOrderSection[]) : [],
          dimensions: Array.isArray(table.dimensions) ? (table.dimensions as WorkOrderDimension[]) : [],
          materials: Array.isArray(table.materials) ? (table.materials as WorkOrderMaterial[]) : [],
          totalLabel: (meta.totalLabel as string) || '',
          notes: d.bodyText || '',
          checklist: Array.isArray(meta.checklist) ? (meta.checklist as WorkOrderCheck[]) : DEFAULT_CHECKLIST.map((c) => ({ ...c })),
        })
      })
      .catch((err) => {
        console.error('수정 생성 데이터 로드 실패:', err)
        alert('작업의뢰서 데이터를 불러오지 못했습니다.')
      })
    return () => { cancelled = true }
  }, [fromId])

  const set = <K extends keyof WorkOrderData>(key: K, value: WorkOrderData[K]) =>
    setData((s) => ({ ...s, [key]: value }))

  // ── 도면 핀 ↔ 치수표 연동 ────────────────────────────────
  const nextPinNumber = (s: WorkOrderData) =>
    Math.max(0, ...s.sections.flatMap((sec) => sec.markers.map((m) => m.n))) + 1

  /** 핀 전체 재번호 (섹션 순서 → 기존 번호 순) + 치수표 번호 동기화 */
  const renumber = (s: WorkOrderData): WorkOrderData => {
    let k = 0
    const map = new Map<number, number>()
    const sections = s.sections.map((sec) => ({
      ...sec,
      markers: [...sec.markers]
        .sort((a, b) => a.n - b.n)
        .map((m) => {
          k += 1
          map.set(m.n, k)
          return { ...m, n: k }
        }),
    }))
    const dimensions = s.dimensions.map((d) =>
      d.n != null && map.has(d.n) ? { ...d, n: map.get(d.n)! } : d,
    )
    return { ...s, sections, dimensions }
  }

  const handleImageClick = (sectionIdx: number, e: React.MouseEvent<HTMLImageElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const x = Math.round(((e.clientX - rect.left) / rect.width) * 1000) / 10
    const y = Math.round(((e.clientY - rect.top) / rect.height) * 1000) / 10

    if (annotateMode === 'dim') {
      // 두 점 클릭 → 치수선 (스캔 양식의 빨간 화살표)
      if (!pendingDim || pendingDim.si !== sectionIdx) {
        setPendingDim({ si: sectionIdx, x, y })
        return
      }
      const label = window.prompt('치수를 입력하세요 (예: 42cm)', '')
      setPendingDim(null)
      if (!label || !label.trim()) return
      const line: WorkOrderDimLine = { x1: pendingDim.x, y1: pendingDim.y, x2: x, y2: y, label: label.trim() }
      setData((s) => ({
        ...s,
        sections: s.sections.map((sec, i) =>
          i === sectionIdx ? { ...sec, dimLines: [...(sec.dimLines ?? []), line] } : sec,
        ),
      }))
      return
    }

    setData((s) => {
      const n = nextPinNumber(s)
      const sections = s.sections.map((sec, i) =>
        i === sectionIdx ? { ...sec, markers: [...sec.markers, { n, x, y }] } : sec,
      )
      const dimensions = [...s.dimensions, { n, part: '', value: '', note: '' }]
      return { ...s, sections, dimensions }
    })
  }

  const removeDimLine = (sectionIdx: number, idx: number) => {
    const line = (data.sections[sectionIdx]?.dimLines ?? [])[idx]
    if (!line || !confirm(`치수선 "${line.label}" 을 삭제할까요?`)) return
    setData((s) => ({
      ...s,
      sections: s.sections.map((sec, i) =>
        i === sectionIdx ? { ...sec, dimLines: (sec.dimLines ?? []).filter((_, j) => j !== idx) } : sec,
      ),
    }))
  }

  // 손그림 → 도면풍 변환 / 원본 복원
  const handleSketchify = async (sectionIdx: number) => {
    const sec = data.sections[sectionIdx]
    if (!sec?.imageUrl) return
    if (
      (sec.markers.length > 0 || (sec.dimLines ?? []).length > 0) &&
      !confirm('변환하면 배경이 잘려 나가 기존 핀·치수선 위치가 어긋날 수 있습니다.\n변환 후 핀·치수선을 다시 찍는 것을 권장합니다. 계속할까요?')
    )
      return
    setSketching(true)
    try {
      const raw = sec.rawUrl ?? sec.imageUrl
      const converted = await sketchToDrawing(raw)
      setData((s) => ({
        ...s,
        sections: s.sections.map((x, i) => (i === sectionIdx ? { ...x, imageUrl: converted, rawUrl: raw } : x)),
      }))
    } catch (e) {
      alert('도면 변환 실패: ' + (e instanceof Error ? e.message : String(e)))
    } finally {
      setSketching(false)
    }
  }

  const handleRestoreRaw = (sectionIdx: number) => {
    setData((s) => ({
      ...s,
      sections: s.sections.map((x, i) =>
        i === sectionIdx && x.rawUrl ? { ...x, imageUrl: x.rawUrl, rawUrl: undefined } : x,
      ),
    }))
  }

  const removePin = (n: number) => {
    setData((s) =>
      renumber({
        ...s,
        sections: s.sections.map((sec) => ({ ...sec, markers: sec.markers.filter((m) => m.n !== n) })),
        dimensions: s.dimensions.filter((d) => d.n !== n),
      }),
    )
  }

  const removeDimension = (idx: number) => {
    const row = data.dimensions[idx]
    if (row?.n != null) removePin(row.n)
    else setData((s) => ({ ...s, dimensions: s.dimensions.filter((_, i) => i !== idx) }))
  }

  // ── 섹션/자재 이미지 업로드 ───────────────────────────────
  const handleSectionImage = async (file: File) => {
    setUploadingImg(true)
    try {
      const url = await resizeImage(file, 1600)
      const idx = sectionTargetRef.current
      setData((s) => ({
        ...s,
        sections: s.sections.map((sec, i) => (i === idx ? { ...sec, imageUrl: url } : sec)),
      }))
    } catch (e) {
      alert('이미지 처리 실패: ' + (e instanceof Error ? e.message : String(e)))
    } finally {
      setUploadingImg(false)
    }
  }

  const handleMaterialImage = async (file: File) => {
    setUploadingImg(true)
    try {
      const url = await resizeImage(file, 800)
      const idx = materialTargetRef.current
      setData((s) => ({
        ...s,
        materials: s.materials.map((m, i) => (i === idx ? { ...m, imageUrl: url } : m)),
      }))
    } catch (e) {
      alert('이미지 처리 실패: ' + (e instanceof Error ? e.message : String(e)))
    } finally {
      setUploadingImg(false)
    }
  }

  const senderLine = useMemo(() => profile?.name || '디안', [profile])
  const filenameBase = useMemo(
    () => `${docNumber}_작업의뢰서_${safeFilePart(data.styleNo || data.workshop, '작업')}`,
    [docNumber, data.styleNo, data.workshop],
  )

  const missingChecks = data.checklist.filter((c) => !c.checked && c.label.trim())

  // ── 다운로드/복사 ────────────────────────────────────────
  const handleDownloadPDF = async () => {
    setDownloading('pdf')
    try {
      await downloadPDF(filenameBase, 'document-print-area', data.orientation)
    } catch (e) {
      console.error('[PDF 생성 실패]', e)
      alert('PDF 생성 실패\n' + (e instanceof Error ? e.message : String(e)))
    }
    setDownloading('')
  }

  const handleDownloadJPG = async () => {
    setDownloading('jpg')
    try {
      await downloadJPG(filenameBase)
    } catch (e) {
      console.error('[JPG 생성 실패]', e)
      alert('JPG 생성 실패\n' + (e instanceof Error ? e.message : String(e)))
    }
    setDownloading('')
  }

  const handleCopyImage = async () => {
    setCopyImgState('copying')
    const result = await copyImageToClipboard('document-print-area')
    if (result.ok) {
      setCopyImgState('done')
      setTimeout(() => setCopyImgState('idle'), 1500)
    } else {
      setCopyImgState('idle')
      alert('이미지 복사 실패' + (result.ok === false && result.error ? '\n' + result.error : ''))
    }
  }

  const handleCopyText = async () => {
    const lines: string[] = [
      `[작업의뢰서] ${data.styleNo}${data.brand ? ` (${data.brand})` : ''}`,
      `작업처 : ${data.workshop} / 의뢰일 : ${data.requestDate}${data.dueDate ? ` / 납기 : ${data.dueDate}` : ''}${data.quantity ? ` / 수량 : ${data.quantity}` : ''}`,
      ...data.specs.filter((s) => s.label.trim()).map((s) => `✱ ${s.label}${s.value ? ` : ${s.value}` : ''}`),
    ]
    const dims = data.dimensions.filter((d) => d.part.trim() || d.value.trim())
    if (dims.length) {
      lines.push('— 치수 —')
      dims.forEach((d) => lines.push(`${d.n != null ? `(${d.n}) ` : ''}${d.part} : ${d.value}${d.note ? ` (${d.note})` : ''}`))
    }
    const mats = data.materials.filter((m) => m.name.trim())
    if (mats.length) {
      lines.push('— 원단·자재 —')
      mats.forEach((m) => lines.push(`✱ ${m.name}${m.qty ? ` (${m.qty})` : ''}${m.part ? ` / ${m.part}` : ''}${m.note ? ` / ${m.note}` : ''}`))
      if (data.totalLabel) lines.push(`총 ${data.totalLabel}`)
    }
    if (data.notes.trim()) {
      lines.push('— 요청·주의사항 —', data.notes.trim())
    }
    lines.push('', `${senderLine} 드림 · 문서번호 ${docNumber}`)
    const ok = await copyToClipboard(lines.join('\n'))
    if (ok) {
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } else alert('복사에 실패했습니다.')
  }

  // ── 발행 및 저장 ─────────────────────────────────────────
  const handleSave = async () => {
    if (!data.workshop.trim()) { alert('작업처를 입력해주세요.'); return }
    if (!data.styleNo.trim()) { alert('STYLE NO.(품명)를 입력해주세요.'); return }
    if (missingChecks.length > 0 && !confirm(`체크리스트 미확인 항목이 있습니다:\n- ${missingChecks.map((c) => c.label).join('\n- ')}\n\n이대로 발행할까요?`)) return

    setSaving(true)
    setSavePhase('photo')
    let uploaded: WorkOrderData
    try {
      // data: URL 이미지 → 스토리지 업로드 후 공개 URL 로 치환
      const sections = await Promise.all(
        data.sections.map(async ({ rawUrl: _raw, ...sec }, i) => ({
          ...sec,
          imageUrl: sec.imageUrl ? await uploadPhoto(sec.imageUrl, `${filenameBase}_도면${i + 1}.jpg`) : '',
        })),
      )
      const materials = await Promise.all(
        data.materials.map(async (m, i) => ({
          ...m,
          imageUrl: m.imageUrl ? await uploadPhoto(m.imageUrl, `${filenameBase}_자재${i + 1}.jpg`) : '',
        })),
      )
      uploaded = { ...data, sections, materials }
      setData(uploaded)
    } catch (e) {
      alert('사진 업로드 실패: ' + (e instanceof Error ? e.message : String(e)))
      setSaving(false); setSavePhase('')
      return
    }

    setSavePhase('db')
    let savedId: string | null = null
    try {
      const res = await fetch('/api/documents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: DOC_TYPE,
          title: `작업의뢰서 - ${uploaded.styleNo}`,
          recipientClientId: workshopClientId || null,
          recipientName: uploaded.workshop,
          ccLine: '',
          senderLine,
          bodyText: uploaded.notes,
          tableJson: {
            sections: uploaded.sections,
            dimensions: uploaded.dimensions,
            materials: uploaded.materials,
          },
          metaJson: {
            orientation: uploaded.orientation,
            brand: uploaded.brand,
            styleNo: uploaded.styleNo,
            requestDate: uploaded.requestDate,
            dueDate: uploaded.dueDate,
            designer: uploaded.designer,
            quantity: uploaded.quantity,
            specs: uploaded.specs,
            checklist: uploaded.checklist,
            totalLabel: uploaded.totalLabel,
          },
          documentNumber: docNumber,
        }),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        alert('저장 실패: ' + (err.error || res.status))
        setSaving(false); setSavePhase('')
        return
      }
      const saved = await res.json()
      savedId = saved.id
    } catch {
      alert('저장 실패')
      setSaving(false); setSavePhase('')
      return
    }

    if (ROOT_FOLDER_ID && savedId) {
      setSavePhase('drive')
      try {
        const token = await getToken()
        const folderId = await getOrCreateFolder('공문 모음', ROOT_FOLDER_ID, token)
        const [pdfBlob, jpgBlob] = await Promise.all([
          getPDFBlob('document-print-area', data.orientation),
          getCanvasBlob('document-print-area', 'image/jpeg', 0.95),
        ])
        const [driveFileId, driveJpgId] = await Promise.all([
          uploadToDrive(pdfBlob, `${filenameBase}.pdf`, 'application/pdf', folderId, token),
          uploadToDrive(jpgBlob, `${filenameBase}.jpg`, 'image/jpeg', folderId, token),
        ])
        await fetch(`/api/documents/${savedId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ driveFileId, driveJpgId }),
        })
      } catch (driveErr) {
        console.error('Drive upload failed:', driveErr)
        alert(`구글 드라이브 저장 실패: ${driveErr instanceof Error ? driveErr.message : '알 수 없는 오류'}\n\n작업의뢰서는 DB에 저장되었습니다.`)
      }
    }

    setSaving(false)
    setSavePhase('')
    setSavedFlash(true)
    setTimeout(() => setSavedFlash(false), 3000)
    try {
      const r = await fetch('/api/documents/next-number')
      const j = await r.json()
      if (j.documentNumber) setDocNumber(j.documentNumber)
    } catch {}
  }

  const handleReset = async () => {
    if (!confirm('작성한 내용을 모두 초기화할까요?\n저장된 작업의뢰서는 영향받지 않습니다.')) return
    setData({ ...DEFAULT_DATA, requestDate: todayDotted(), checklist: DEFAULT_CHECKLIST.map((c) => ({ ...c })), specs: [{ label: '실 컬러', value: '' }], sections: [{ ...EMPTY_SECTION, title: '앞면' }] })
    setWorkshopClientId('')
    setSavedFlash(false)
    try {
      const r = await fetch('/api/documents/next-number')
      const j = await r.json()
      if (j.documentNumber) setDocNumber(j.documentNumber)
    } catch {}
  }

  const previewScale = data.orientation === 'landscape' ? 0.68 : 0.86

  return (
    <div className="space-y-4">
      {/* 숨은 파일 입력 */}
      <input ref={sectionFileRef} type="file" accept="image/*" className="hidden"
        onChange={(e) => { const f = e.target.files?.[0]; if (f) handleSectionImage(f); e.target.value = '' }} />
      <input ref={materialFileRef} type="file" accept="image/*" className="hidden"
        onChange={(e) => { const f = e.target.files?.[0]; if (f) handleMaterialImage(f); e.target.value = '' }} />

      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <Link href="/documents" className="text-xs text-slate-500 hover:text-slate-900 inline-flex items-center gap-1">
            <ArrowLeft className="w-3 h-3" /> 공문 목록
          </Link>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2 mt-1">
            <Scissors className="w-6 h-6 text-orange-600" />
            작업의뢰서 작성
          </h1>
          <p className="text-sm text-slate-500">
            쿠션·가방·커튼 등 외주 제작 의뢰 — 도면을 클릭해 번호 핀을 찍으면 치수표와 자동 연동됩니다.
          </p>
        </div>
        <div className="flex gap-2 flex-wrap">
          <Button variant="outline" size="sm" onClick={handleDownloadJPG} disabled={!!downloading} className="gap-1">
            <ImageIcon className="w-3.5 h-3.5" />{downloading === 'jpg' ? '생성 중...' : 'JPG'}
          </Button>
          <Button variant="outline" size="sm" onClick={handleDownloadPDF} disabled={!!downloading} className="gap-1">
            <FileDown className="w-3.5 h-3.5" />{downloading === 'pdf' ? '생성 중...' : 'PDF'}
          </Button>
          <Button variant="outline" size="sm" onClick={handleCopyImage} disabled={copyImgState !== 'idle'} className="gap-1">
            {copyImgState === 'done' ? <Check className="w-3.5 h-3.5 text-green-600" /> : <Copy className="w-3.5 h-3.5" />}
            {copyImgState === 'copying' ? '복사 중...' : copyImgState === 'done' ? '복사됨!' : '이미지 복사'}
          </Button>
          <Button size="sm" onClick={handleSave} disabled={saving} className="gap-1" title="DB + 구글 드라이브에 저장">
            {savePhase === 'drive' || savePhase === 'photo' ? <CloudUpload className="w-3.5 h-3.5 animate-pulse" /> : <Save className="w-3.5 h-3.5" />}
            {savePhase === 'photo' ? '사진 업로드 중...' : savePhase === 'db' ? 'DB 저장 중...' : savePhase === 'drive' ? '드라이브 저장 중...' : savedFlash ? '저장됨 ✓' : '발행 및 저장'}
          </Button>
          <Button size="sm" variant="outline" onClick={handleReset} disabled={saving} className="gap-1">
            <RotateCcw className="w-3.5 h-3.5" />리셋
          </Button>
        </div>
      </div>

      {savedFlash && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-md px-3 py-2 text-sm flex items-center gap-2">
          <Check className="w-4 h-4" />
          <span>저장 완료. JPG/PDF 다운로드 또는 이미지 복사로 작업처에 전달할 수 있습니다.</span>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-[480px_1fr] gap-4 items-start">
        <div className="space-y-3">
          {/* ── 기본 정보 ── */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm flex items-center justify-between">
                기본 정보
                <span className="flex items-center gap-2">
                  {/* 용지 방향 */}
                  <span className="flex gap-1">
                    {([['landscape', '가로'], ['portrait', '세로']] as const).map(([v, label]) => (
                      <button key={v} type="button" onClick={() => set('orientation', v as WorkOrderOrientation)}
                        className={`px-2 py-0.5 text-[11px] font-semibold rounded border transition ${
                          data.orientation === v ? 'border-orange-400 bg-orange-50 text-orange-700' : 'border-slate-200 bg-white text-slate-500'
                        }`}>
                        {label}
                      </button>
                    ))}
                  </span>
                  <button type="button" onClick={() => setHistoryOpen(true)} title="발행 이력"
                    className="font-mono text-xs text-slate-500 font-normal inline-flex items-center gap-1 hover:text-blue-600 hover:underline">
                    <History className="w-3 h-3" />{docNumber || '...'}
                  </button>
                </span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <Label className="text-xs mb-1 block">STYLE NO. / 품명</Label>
                  <Input value={data.styleNo} onChange={(e) => set('styleNo', e.target.value)} placeholder="색동 토트백 M" />
                </div>
                <div>
                  <Label className="text-xs mb-1 block">브랜드</Label>
                  <Input value={data.brand} onChange={(e) => set('brand', e.target.value)} />
                </div>
              </div>
              <div>
                <Label className="text-xs mb-1 block">작업처 (제작 업체)</Label>
                <ClientCombobox clients={clients} value={workshopClientId}
                  onChange={(id, c) => { setWorkshopClientId(id); if (c) set('workshop', c.name) }} />
                <Input className="mt-1" value={data.workshop} onChange={(e) => set('workshop', e.target.value)} placeholder="인우사" />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <Label className="text-xs mb-1 block">의뢰일</Label>
                  <Input value={data.requestDate} onChange={(e) => set('requestDate', e.target.value)} placeholder="26.11.9" />
                </div>
                <div>
                  <Label className="text-xs mb-1 block">납기일</Label>
                  <Input value={data.dueDate} onChange={(e) => set('dueDate', e.target.value)} placeholder="26.11.30" />
                </div>
                <div>
                  <Label className="text-xs mb-1 block">수량</Label>
                  <Input value={data.quantity} onChange={(e) => set('quantity', e.target.value)} placeholder="60개" />
                </div>
              </div>
              <div>
                <Label className="text-xs mb-1 block">DESIGNER / 담당</Label>
                <Input value={data.designer} onChange={(e) => set('designer', e.target.value)} />
              </div>
            </CardContent>
          </Card>

          {/* ── 사양 ── */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">사양 <span className="text-xs font-normal text-slate-400">— 문서 상단에 빨간 ✱ 로 표시</span></CardTitle>
            </CardHeader>
            <CardContent className="space-y-1.5">
              <div className="flex flex-wrap gap-1 mb-1">
                {SPEC_PRESETS.map((p) => (
                  <button key={p} type="button"
                    onClick={() => setData((s) => ({ ...s, specs: [...s.specs, { label: p, value: '' }] }))}
                    className="px-1.5 py-0.5 text-[10.5px] rounded border border-slate-200 text-slate-500 hover:border-orange-300 hover:text-orange-600">
                    + {p}
                  </button>
                ))}
              </div>
              {data.specs.map((spec, i) => (
                <div key={i} className="flex items-center gap-1">
                  <Input className="h-8 text-xs w-28 shrink-0" value={spec.label} placeholder="항목"
                    onChange={(e) => setData((s) => ({ ...s, specs: s.specs.map((x, j) => j === i ? { ...x, label: e.target.value } : x) }))} />
                  <Input className="h-8 text-xs flex-1" value={spec.value} placeholder="내용 (예: 회색)"
                    onChange={(e) => setData((s) => ({ ...s, specs: s.specs.map((x, j) => j === i ? { ...x, value: e.target.value } : x) }))} />
                  <button type="button" onClick={() => setData((s) => ({ ...s, specs: s.specs.filter((_, j) => j !== i) }))}
                    className="shrink-0 text-slate-300 hover:text-red-500 p-1"><X className="w-3.5 h-3.5" /></button>
                </div>
              ))}
              <Button type="button" variant="outline" size="sm" className="w-full gap-1"
                onClick={() => setData((s) => ({ ...s, specs: [...s.specs, { label: '', value: '' }] }))}>
                <Plus className="w-3.5 h-3.5" /> 사양 추가
              </Button>
            </CardContent>
          </Card>

          {/* ── 도면/사진 ── */}
          <Card className="border-orange-200">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm flex items-center justify-between flex-wrap gap-1">
                <span>도면 / 사진</span>
                <span className="flex gap-1">
                  {([['pin', '📍 핀+치수표'], ['dim', '📏 치수선 그리기']] as const).map(([v, label]) => (
                    <button key={v} type="button"
                      onClick={() => { setAnnotateMode(v); setPendingDim(null) }}
                      className={`px-2 py-0.5 text-[11px] font-semibold rounded border transition ${
                        annotateMode === v ? 'border-orange-400 bg-orange-50 text-orange-700' : 'border-slate-200 bg-white text-slate-500'
                      }`}>
                      {label}
                    </button>
                  ))}
                </span>
                <span className="w-full text-[11px] font-normal text-slate-400">
                  {annotateMode === 'pin'
                    ? '이미지를 클릭하면 번호 핀 + 치수표 행이 추가됩니다. 핀 클릭 = 삭제'
                    : pendingDim
                      ? '끝점을 클릭하세요 — 치수를 입력하면 화살표 치수선이 그려집니다'
                      : '시작점 → 끝점 두 번 클릭으로 도면 위에 화살표 치수선을 그립니다. 치수 라벨 클릭 = 삭제'}
                </span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {data.sections.map((sec, si) => (
                <div key={si} className="rounded-md border border-slate-200 p-2 space-y-1.5">
                  <div className="flex items-center gap-1">
                    <Input className="h-8 text-xs flex-1" value={sec.title} placeholder="섹션 이름 (앞면 등)"
                      onChange={(e) => setData((s) => ({ ...s, sections: s.sections.map((x, j) => j === si ? { ...x, title: e.target.value } : x) }))} />
                    <Button type="button" variant="outline" size="sm" className="h-8 gap-1 shrink-0"
                      onClick={() => { sectionTargetRef.current = si; sectionFileRef.current?.click() }}>
                      {uploadingImg ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ImagePlus className="w-3.5 h-3.5" />}
                      {sec.imageUrl ? '교체' : '이미지'}
                    </Button>
                    <button type="button" className="shrink-0 text-slate-300 hover:text-red-500 p-1" title="섹션 삭제"
                      onClick={() => setData((s) => renumber({
                        ...s,
                        dimensions: s.dimensions.filter((d) => d.n == null || !sec.markers.some((m) => m.n === d.n)),
                        sections: s.sections.filter((_, j) => j !== si),
                      }))}>
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {SECTION_PRESETS.map((p) => (
                      <button key={p} type="button"
                        onClick={() => setData((s) => ({ ...s, sections: s.sections.map((x, j) => j === si ? { ...x, title: p } : x) }))}
                        className={`px-1.5 py-0.5 text-[10px] rounded border ${sec.title === p ? 'border-orange-400 bg-orange-50 text-orange-700' : 'border-slate-200 text-slate-400 hover:text-orange-600'}`}>
                        {p}
                      </button>
                    ))}
                  </div>
                  {sec.imageUrl && (
                    <>
                      <FormSectionImage
                        sec={sec}
                        onImageClick={(e) => handleImageClick(si, e)}
                        onPinClick={removePin}
                        onDimLabelClick={(idx) => removeDimLine(si, idx)}
                        pendingDot={pendingDim?.si === si ? { x: pendingDim.x, y: pendingDim.y } : null}
                      />
                      <div className="flex gap-1">
                        <Button type="button" variant="outline" size="sm" className="h-7 gap-1 text-[11px]"
                          onClick={() => handleSketchify(si)} disabled={sketching}
                          title="손그림 사진의 배경을 지우고 선만 또렷한 도면풍으로 변환">
                          {sketching ? <Loader2 className="w-3 h-3 animate-spin" /> : '✏️'} 도면풍 변환
                        </Button>
                        {sec.rawUrl && (
                          <Button type="button" variant="outline" size="sm" className="h-7 text-[11px]"
                            onClick={() => handleRestoreRaw(si)}>
                            원본으로
                          </Button>
                        )}
                      </div>
                    </>
                  )}
                  <Input className="h-8 text-xs" value={sec.note} placeholder="섹션 메모 (예: 앞면 나염 들어감)"
                    onChange={(e) => setData((s) => ({ ...s, sections: s.sections.map((x, j) => j === si ? { ...x, note: e.target.value } : x) }))} />
                </div>
              ))}
              <Button type="button" variant="outline" size="sm" className="w-full gap-1"
                onClick={() => setData((s) => ({ ...s, sections: [...s.sections, { ...EMPTY_SECTION }] }))}>
                <Plus className="w-3.5 h-3.5" /> 도면 섹션 추가
              </Button>
            </CardContent>
          </Card>

          {/* ── 치수표 ── */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">치수 <span className="text-xs font-normal text-slate-400">— 핀 번호와 연동, 핀 없는 치수도 추가 가능</span></CardTitle>
            </CardHeader>
            <CardContent className="space-y-1.5">
              {data.dimensions.map((d, i) => (
                <div key={i} className="flex items-center gap-1">
                  <span className="w-6 shrink-0 text-center">{d.n != null ? <Pin n={d.n} size={16} /> : <span className="text-[10px] text-slate-300">–</span>}</span>
                  <Input className="h-8 text-xs flex-1" value={d.part} placeholder="부위 (끈 길이)"
                    onChange={(e) => setData((s) => ({ ...s, dimensions: s.dimensions.map((x, j) => j === i ? { ...x, part: e.target.value } : x) }))} />
                  <Input className="h-8 text-xs w-20 shrink-0 text-right" value={d.value} placeholder="58cm"
                    onChange={(e) => setData((s) => ({ ...s, dimensions: s.dimensions.map((x, j) => j === i ? { ...x, value: e.target.value } : x) }))} />
                  <Input className="h-8 text-xs w-24 shrink-0" value={d.note} placeholder="비고"
                    onChange={(e) => setData((s) => ({ ...s, dimensions: s.dimensions.map((x, j) => j === i ? { ...x, note: e.target.value } : x) }))} />
                  <button type="button" onClick={() => removeDimension(i)} className="shrink-0 text-slate-300 hover:text-red-500 p-1">
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
              <Button type="button" variant="outline" size="sm" className="w-full gap-1"
                onClick={() => setData((s) => ({ ...s, dimensions: [...s.dimensions, { n: null, part: '', value: '', note: '' }] }))}>
                <Plus className="w-3.5 h-3.5" /> 치수 행 추가 (핀 없이)
              </Button>
            </CardContent>
          </Card>

          {/* ── 원단·자재 ── */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm flex items-center justify-between">
                <span>원단 · 자재 <span className="text-xs font-normal text-slate-400">— 스와치 사진 첨부</span></span>
                <span className="flex items-center gap-1 text-xs font-normal text-slate-500">
                  총
                  <Input className="h-7 w-20 text-xs" value={data.totalLabel} placeholder="60개"
                    onChange={(e) => set('totalLabel', e.target.value)} />
                </span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-1.5">
              {data.materials.map((m, i) => (
                <div key={i} className="flex items-center gap-1">
                  <button type="button" title="스와치 사진"
                    onClick={() => { materialTargetRef.current = i; materialFileRef.current?.click() }}
                    className="w-12 h-9 shrink-0 rounded border border-slate-200 overflow-hidden bg-slate-50 flex items-center justify-center hover:border-orange-300">
                    {m.imageUrl
                      // eslint-disable-next-line @next/next/no-img-element
                      ? <img src={m.imageUrl} alt="" className="w-full h-full object-cover" />
                      : <ImagePlus className="w-3.5 h-3.5 text-slate-300" />}
                  </button>
                  <Input className="h-8 text-xs flex-[2] min-w-0" value={m.name} placeholder="원단명 (보석단_항)"
                    onChange={(e) => setData((s) => ({ ...s, materials: s.materials.map((x, j) => j === i ? { ...x, name: e.target.value } : x) }))} />
                  <Input className="h-8 text-xs w-16 shrink-0" value={m.qty} placeholder="15개"
                    onChange={(e) => setData((s) => ({ ...s, materials: s.materials.map((x, j) => j === i ? { ...x, qty: e.target.value } : x) }))} />
                  <Input className="h-8 text-xs w-16 shrink-0" value={m.part} placeholder="부위"
                    onChange={(e) => setData((s) => ({ ...s, materials: s.materials.map((x, j) => j === i ? { ...x, part: e.target.value } : x) }))} />
                  <Input className="h-8 text-xs w-16 shrink-0" value={m.note} placeholder="비고"
                    onChange={(e) => setData((s) => ({ ...s, materials: s.materials.map((x, j) => j === i ? { ...x, note: e.target.value } : x) }))} />
                  <button type="button" onClick={() => setData((s) => ({ ...s, materials: s.materials.filter((_, j) => j !== i) }))}
                    className="shrink-0 text-slate-300 hover:text-red-500 p-1"><X className="w-3.5 h-3.5" /></button>
                </div>
              ))}
              <Button type="button" variant="outline" size="sm" className="w-full gap-1"
                onClick={() => setData((s) => ({ ...s, materials: [...s.materials, { ...EMPTY_MATERIAL }] }))}>
                <Plus className="w-3.5 h-3.5" /> 자재 추가
              </Button>
            </CardContent>
          </Card>

          {/* ── 요청사항 ── */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm flex items-center justify-between">
                요청 · 주의사항
                <button type="button" onClick={handleCopyText} title="작업의뢰 내용을 메신저용 텍스트로 복사"
                  className={`inline-flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded border transition ${
                    copied ? 'border-emerald-300 bg-emerald-50 text-emerald-700' : 'border-slate-200 bg-white text-slate-600 hover:border-blue-300 hover:text-blue-600'
                  }`}>
                  {copied ? <><Check className="w-3 h-3" />복사됨</> : <><Copy className="w-3 h-3" />텍스트 복사</>}
                </button>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <Textarea value={data.notes} rows={5} className="font-mono text-sm leading-relaxed"
                placeholder={'예:\n- 원산지 라벨 뒷면 안쪽 부착\n- 로고 좌우 중앙 W6.7*H8cm\n- 샘플 1개 선행 확인 후 본작업'}
                onChange={(e) => set('notes', e.target.value)} />
            </CardContent>
          </Card>

          {/* ── 체크리스트 ── */}
          <Card className={missingChecks.length ? 'border-amber-300 bg-amber-50/40' : ''}>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">
                전달 체크리스트
                {missingChecks.length > 0 && <span className="text-xs font-normal text-amber-700 ml-2">미확인 {missingChecks.length}건</span>}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-1">
              {data.checklist.map((c, i) => (
                <div key={i} className="flex items-center gap-2">
                  <input type="checkbox" checked={c.checked} className="w-3.5 h-3.5 accent-orange-500"
                    onChange={(e) => setData((s) => ({ ...s, checklist: s.checklist.map((x, j) => j === i ? { ...x, checked: e.target.checked } : x) }))} />
                  <Input className="h-7 text-xs flex-1 border-transparent focus:border-slate-200 px-1" value={c.label}
                    onChange={(e) => setData((s) => ({ ...s, checklist: s.checklist.map((x, j) => j === i ? { ...x, label: e.target.value } : x) }))} />
                  <button type="button" onClick={() => setData((s) => ({ ...s, checklist: s.checklist.filter((_, j) => j !== i) }))}
                    className="shrink-0 text-slate-300 hover:text-red-500 p-0.5"><X className="w-3 h-3" /></button>
                </div>
              ))}
              <Button type="button" variant="outline" size="sm" className="w-full gap-1"
                onClick={() => setData((s) => ({ ...s, checklist: [...s.checklist, { label: '', checked: false }] }))}>
                <Plus className="w-3.5 h-3.5" /> 항목 추가
              </Button>
            </CardContent>
          </Card>
        </div>

        {/* ── A4 미리보기 ── */}
        <div className="bg-slate-100 rounded-xl p-4 overflow-auto max-h-[calc(100vh-130px)]">
          <div className="origin-top-left shadow-xl" style={{ transform: `scale(${previewScale})`, width: data.orientation === 'landscape' ? 1123 : 794 }}>
            <WorkOrderDocument
              data={data}
              documentNumber={docNumber || 'YYYYMMDD01'}
              company={{ name: profile?.name, phone: profile?.phone, email: profile?.email }}
            />
          </div>
        </div>
      </div>

      <DocumentHistoryDialog
        open={historyOpen}
        onOpenChange={setHistoryOpen}
        currentDocumentNumber={docNumber}
        onReuse={(doc) => {
          if (doc.type === DOC_TYPE) router.push(`/documents/new/work-order?from=${doc.id}`)
          else alert('작업의뢰서만 다시 사용할 수 있습니다.')
        }}
      />
    </div>
  )
}
