'use client'

import {useLayoutEffect, useRef, useState} from 'react'
import {ArrowDown, ArrowUp} from 'lucide-react'
import {
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import RankIcon from '@/src/components/global/RankIcon'
import separateNumber from '@/lib/functions/separateNumber'
import {cn} from '@/lib/utils'
import type {ColumnDef, SummaryRow} from './columns'

export interface SortState {
  id: string
  dir: 'asc' | 'desc'
}

interface SummaryTableProps {
  columns: ColumnDef[]
  rows: SummaryRow[]
  values: number[][]
  totals: number[]
  sort: SortState | null
  onSort: (id: string) => void
  onMove: (from: string, to: string) => void
  isLoading: boolean
}

interface DragState {
  from: number
  target: number
  startX: number
  rects: DOMRect[]
  active: boolean
}

const format = (value: number) => separateNumber(value)

const shiftStyle = (index: number) => ({
  translate: `var(--shift-${index}, 0px) 0`,
})

function SortMark({sort, id}: {sort: SortState | null; id: string}) {
  if (sort?.id !== id) return null

  return sort.dir === 'asc' ? (
    <ArrowUp className="size-3" />
  ) : (
    <ArrowDown className="size-3" />
  )
}

export default function SummaryTable({
  columns,
  rows,
  values,
  totals,
  sort,
  onSort,
  onMove,
  isLoading,
}: SummaryTableProps) {
  const tableRef = useRef<HTMLTableElement>(null)
  const headRefs = useRef<(HTMLTableCellElement | null)[]>([])
  const drag = useRef<DragState | null>(null)
  const suppressClick = useRef(false)
  const [dragIndex, setDragIndex] = useState<number | null>(null)
  const [settling, setSettling] = useState(false)

  const setShift = (index: number, px: number) =>
    tableRef.current?.style.setProperty(`--shift-${index}`, `${px}px`)

  useLayoutEffect(() => {
    if (dragIndex !== null) return

    columns.forEach((_, index) => setShift(index, 0))
  }, [dragIndex, columns])

  const startDrag = (index: number) => (e: React.PointerEvent) => {
    if (e.button !== 0 || dragIndex !== null) return

    suppressClick.current = false
    drag.current = {
      from: index,
      target: index,
      startX: e.clientX,
      rects: headRefs.current
        .slice(0, columns.length)
        .map(el => el!.getBoundingClientRect()),
      active: false,
    }
  }

  const moveDrag = (e: React.PointerEvent<HTMLTableCellElement>) => {
    const d = drag.current

    if (!d) return

    const dx = e.clientX - d.startX

    if (!d.active) {
      if (Math.abs(dx) < 5) return

      d.active = true
      e.currentTarget.setPointerCapture(e.pointerId)
      setDragIndex(d.from)
    }

    const width = d.rects[d.from].width
    const center = d.rects[d.from].left + width / 2 + dx

    d.target = d.rects.filter(
      (rect, j) => j !== d.from && rect.left + rect.width / 2 < center,
    ).length

    d.rects.forEach((_, j) =>
      setShift(
        j,
        j === d.from
          ? dx
          : j > d.from && j <= d.target
            ? -width
            : j < d.from && j >= d.target
              ? width
              : 0,
      ),
    )
  }

  const endDrag = () => {
    const d = drag.current
    drag.current = null

    if (!d?.active) return

    suppressClick.current = true

    const {from, target, rects} = d

    setSettling(true)
    setShift(
      from,
      target > from
        ? rects[target].right - rects[from].right
        : rects[target].left - rects[from].left,
    )

    setTimeout(() => {
      setSettling(false)
      setDragIndex(null)
      if (target !== from) onMove(columns[from].id, columns[target].id)
    }, 200)
  }

  const moving = 'transition-[translate] duration-200 ease-out'

  const cellClass = (index: number, isHead: boolean) =>
    dragIndex === null
      ? undefined
      : index === dragIndex
        ? cn(
            'bg-muted shadow-lg',
            isHead ? 'z-[25] cursor-grabbing' : 'relative z-[5]',
            settling && moving,
          )
        : moving

  const head =
    'bg-background text-muted-foreground sticky z-20 h-11 px-3 text-sm font-medium'

  return (
    <div
      className={cn(
        'relative min-h-0 flex-1 overflow-auto rounded-xl border [contain:inline-size]',
        isLoading && 'opacity-60 transition-opacity',
      )}>
      <table
        ref={tableRef}
        className="w-full min-w-max caption-bottom text-base">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead
              className={cn(head, 'top-0 left-0 z-30 min-w-52 pl-3')}
              aria-sort={
                sort?.id === 'name'
                  ? sort.dir === 'asc'
                    ? 'ascending'
                    : 'descending'
                  : 'none'
              }>
              <button
                type="button"
                className="flex items-center gap-1"
                onClick={() => onSort('name')}>
                Сотрудник
                <SortMark sort={sort} id="name" />
              </button>
            </TableHead>
            {columns.map((column, index) => (
              <TableHead
                key={column.id}
                ref={el => {
                  headRefs.current[index] = el
                }}
                title={`${column.title}: ${column.sums}`}
                onPointerDown={startDrag(index)}
                onPointerMove={moveDrag}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
                onClickCapture={e => {
                  if (!suppressClick.current) return

                  suppressClick.current = false
                  e.stopPropagation()
                }}
                style={shiftStyle(index)}
                className={cn(
                  head,
                  'top-0 cursor-grab touch-none text-right select-none',
                  cellClass(index, true),
                )}
                aria-sort={
                  sort?.id === column.id
                    ? sort.dir === 'asc'
                      ? 'ascending'
                      : 'descending'
                    : 'none'
                }>
                <button
                  type="button"
                  className="ml-auto flex cursor-[inherit] items-center gap-1 whitespace-nowrap"
                  onClick={() => onSort(column.id)}>
                  {column.title}
                  <SortMark sort={sort} id={column.id} />
                </button>
              </TableHead>
            ))}
          </TableRow>
          <TableRow className="hover:bg-transparent">
            <TableHead
              className={cn(
                head,
                'text-foreground top-11 left-0 z-30 h-10 border-b pl-3',
              )}>
              Итого ({rows.length})
            </TableHead>
            {columns.map((column, index) => (
              <TableHead
                key={column.id}
                style={shiftStyle(index)}
                className={cn(
                  head,
                  'text-foreground top-11 h-10 border-b text-right tabular-nums',
                  cellClass(index, true),
                )}>
                {format(totals[index] ?? 0)}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row, rowIndex) => (
            <TableRow key={row.workerId}>
              <TableCell className="bg-background sticky left-0 z-10 pl-3">
                <div className="flex items-center gap-2">
                  <RankIcon rank={row.rank} className="h-7 w-auto shrink-0" />
                  <span className="truncate">{row.workerName}</span>
                  {row.isFormer && (
                    <span className="text-muted-foreground text-sm">
                      бывший
                    </span>
                  )}
                </div>
              </TableCell>
              {columns.map((column, colIndex) => {
                const value = values[rowIndex]?.[colIndex] ?? 0

                return (
                  <TableCell
                    key={column.id}
                    style={shiftStyle(colIndex)}
                    className={cn(
                      'px-3 text-right tabular-nums',
                      value === 0 && 'text-muted-foreground/50',
                      value < 0 && 'text-destructive',
                      cellClass(colIndex, false),
                    )}>
                    {format(value)}
                  </TableCell>
                )
              })}
            </TableRow>
          ))}
        </TableBody>
      </table>
    </div>
  )
}
