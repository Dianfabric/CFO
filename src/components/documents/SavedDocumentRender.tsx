'use client'

import DocumentLayout from './DocumentLayout'
import PriceChangeTable, { PriceRow } from './PriceChangeTable'
import PriceChangeRangeTable from './PriceChangeRangeTable'
import PriceInfoTable, { PriceInfoRow, DisplayUnit, OptionMode } from './PriceInfoTable'
import PaymentRequestTable, { PaymentItem, VatMode } from './PaymentRequestTable'
import DeliveryConfirmTable from './DeliveryConfirmTable'
import WorkOrderDocument, {
  WorkOrderData,
  WorkOrderDimension,
  WorkOrderMaterial,
  WorkOrderSection,
} from './WorkOrderDocument'
import ResultReportDocument, { ReportPhoto } from './ResultReportDocument'

export interface SavedDoc {
  id: string
  documentNumber: string
  type: string
  title: string
  recipientName: string
  ccLine: string | null
  senderLine: string
  bodyText: string
  tableJson: string | null
  metaJson: string | null
  createdAt: string
}

export interface CompanyProfileLite {
  name?: string
  representative?: string
  businessNumber?: string
  address?: string
  phone?: string
  fax?: string
  email?: string
  website?: string
  logoPath?: string
  sealPath?: string
}

interface Props {
  doc: SavedDoc
  profile: CompanyProfileLite | null
}

function safeJSON<T>(s: string | null): T | null {
  if (!s) return null
  try { return JSON.parse(s) as T } catch { return null }
}

/** 저장된 공문(Saved doc)을 DocumentLayout으로 그대로 재현. */
export default function SavedDocumentRender({ doc, profile }: Props) {
  const tableData = safeJSON<unknown[]>(doc.tableJson)
  const metaData = safeJSON<Record<string, unknown>>(doc.metaJson) ?? {}

  let tableNode: React.ReactNode = null
  if (doc.type === 'PRICE_CHANGE' && Array.isArray(tableData)) {
    const direction = (metaData.direction as 'UP' | 'DOWN') || 'UP'
    const effectiveDate = (metaData.effectiveDate as string) || undefined
    const rangeUnit = (metaData.rangeUnit as 'PERCENT' | 'AMOUNT') || 'PERCENT'
    const rangeMin = Number(metaData.rangeMin ?? 0)
    const rangeMax = Number(metaData.rangeMax ?? 0)
    const showItemTable = metaData.showItemTable !== undefined
      ? !!metaData.showItemTable
      : tableData.length > 0
    const showRangeTable = metaData.showRangeTable !== undefined
      ? !!metaData.showRangeTable
      : tableData.length === 0
    tableNode = (
      <>
        {showRangeTable && (
          <PriceChangeRangeTable
            min={rangeMin} max={rangeMax}
            unit={rangeUnit} direction={direction}
            effectiveDate={showItemTable ? undefined : effectiveDate}
            note={(metaData.rangeNote as string) || undefined}
          />
        )}
        {showRangeTable && showItemTable && <div style={{ height: 18 }} />}
        {showItemTable && tableData.length > 0 && (
          <PriceChangeTable
            rows={tableData as PriceRow[]}
            direction={direction}
            effectiveDate={effectiveDate}
            vipName={(metaData.vipName as string) || undefined}
            recipientName={doc.recipientName}
          />
        )}
      </>
    )
  } else if (doc.type === 'PAYMENT_REQUEST' && Array.isArray(tableData)) {
    const vatMode: VatMode = metaData.vatMode === 'incl' ? 'incl' : 'excl'
    tableNode = <PaymentRequestTable items={tableData as PaymentItem[]} vatMode={vatMode} />
  } else if (doc.type === 'DELIVERY_CONFIRM' && Array.isArray(tableData)) {
    const vatMode: VatMode = metaData.vatMode === 'incl' ? 'incl' : 'excl'
    tableNode = (
      <DeliveryConfirmTable
        items={tableData as PaymentItem[]}
        vatMode={vatMode}
        showAmounts={!!metaData.showAmounts}
        completeKind={(metaData.completeKind as string) || '납품'}
      />
    )
  } else if (doc.type === 'PRICE_INFO' && Array.isArray(tableData)) {
    tableNode = (
      <PriceInfoTable
        rows={tableData as PriceInfoRow[]}
        unit={(metaData.displayUnit as DisplayUnit) || 'YARD'}
        optionMode={(metaData.optionMode as OptionMode) || 'PERCENT'}
        showDiscount={!!metaData.showDiscount}
        showDealer={!!metaData.showDealer}
        showRoll={!!metaData.showRoll}
        showBulk1={!!metaData.showBulk1}
        showBulk2={!!metaData.showBulk2}
        effectiveDate={(metaData.effectiveDate as string) || undefined}
        issueDate={(metaData.issueDate as string) || undefined}
        note={(metaData.tableNote as string) || undefined}
        recipientName={doc.recipientName}
      />
    )
  }

  const issueDateRaw = (metaData.issueDate as string) || ''
  const issueDateDisplay = issueDateRaw
    ? issueDateRaw.replace(/-/g, '. ') + '.'
    : new Date(doc.createdAt).toLocaleDateString('ko-KR').replace(/\./g, '. ').trim() + '.'

  const header = {
    documentNumber: doc.documentNumber,
    recipient: doc.recipientName,
    ccLine: doc.ccLine || undefined,
    sender: doc.senderLine,
    title: doc.title,
    issueDate: issueDateDisplay,
  }
  const footer = {
    name: profile?.name || '회사명을 설정에서 입력하세요',
    representative: profile?.representative,
    businessNumber: profile?.businessNumber,
    address: profile?.address,
    phone: profile?.phone,
    fax: profile?.fax,
    email: profile?.email,
    website: profile?.website,
    logoPath: profile?.logoPath,
    sealPath: profile?.sealPath,
  }

  if (doc.type === 'WORK_ORDER') {
    const table = (safeJSON<Record<string, unknown>>(doc.tableJson) ?? {}) as {
      sections?: WorkOrderSection[]
      dimensions?: WorkOrderDimension[]
      materials?: WorkOrderMaterial[]
    }
    const woData: WorkOrderData = {
      orientation: metaData.orientation === 'portrait' ? 'portrait' : 'landscape',
      brand: (metaData.brand as string) || '디안',
      styleNo: (metaData.styleNo as string) || '',
      workshop: doc.recipientName,
      requestDate: (metaData.requestDate as string) || '',
      dueDate: (metaData.dueDate as string) || '',
      designer: (metaData.designer as string) || '',
      quantity: (metaData.quantity as string) || '',
      specs: Array.isArray(metaData.specs) ? (metaData.specs as WorkOrderData['specs']) : [],
      sections: table.sections ?? [],
      dimensions: table.dimensions ?? [],
      materials: table.materials ?? [],
      totalLabel: (metaData.totalLabel as string) || '',
      notes: doc.bodyText || '',
      checklist: Array.isArray(metaData.checklist) ? (metaData.checklist as WorkOrderData['checklist']) : [],
    }
    return (
      <WorkOrderDocument
        data={woData}
        documentNumber={doc.documentNumber}
        company={{ name: profile?.name, phone: profile?.phone, email: profile?.email }}
      />
    )
  }

  if (doc.type === 'RESULT_REPORT') {
    const items = Array.isArray(tableData) ? (tableData as PaymentItem[]) : []
    return (
      <ResultReportDocument
        header={header}
        body={doc.bodyText}
        bodyLineHeight={1.7}
        items={items}
        vatMode={metaData.vatMode === 'incl' ? 'incl' : 'excl'}
        resultLabel={(metaData.resultLabel as string) || '납품'}
        notes={(metaData.notes as string) || undefined}
        photos={Array.isArray(metaData.photos) ? (metaData.photos as ReportPhoto[]) : []}
        footer={footer}
      />
    )
  }

  return <DocumentLayout header={header} body={doc.bodyText} table={tableNode} footer={footer} />
}
