'use client'

import { type ReactNode, useEffect, useRef } from 'react'

/** One reported index observation in Unix seconds and USDC base units per million tokens. */
export type ChartObservation = {
  readonly timestampSec: bigint
  readonly priceUsdc: bigint
}

type CoverBand = { readonly strike: bigint; readonly ceiling: bigint }
type Point = { readonly x: number; readonly y: number }
type ChartProps = {
  readonly observations: readonly ChartObservation[]
  readonly band: CoverBand | undefined
  readonly description: string
}

const chartHeight = 168
const insets = { top: 16, right: 16, bottom: 16, left: 8 }

/** Plot observed prices and the displayed offer band using the brand's chart tokens. */
export function PriceChart({
  observations,
  band,
  description,
}: ChartProps): ReactNode {
  const element = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = element.current
    if (!canvas || !observations.length) return
    const draw = () => renderChart(canvas, observations, band)
    const resize = new ResizeObserver(draw)
    resize.observe(canvas)
    draw()
    return () => resize.disconnect()
  }, [observations, band])

  return (
    <canvas
      className="priceCanvas"
      ref={element}
      role="img"
      aria-label={description}
    >
      {description}
    </canvas>
  )
}

function renderChart(
  canvas: HTMLCanvasElement,
  observations: ChartProps['observations'],
  band: CoverBand | undefined,
) {
  const ctx = canvas.getContext('2d')
  const width = canvas.clientWidth
  const first = observations[0]
  const last = observations.at(-1)
  if (!ctx || !first || !last || !width) return

  const density = window.devicePixelRatio || 1
  canvas.width = Math.round(width * density)
  canvas.height = Math.round(chartHeight * density)
  ctx.scale(density, density)
  ctx.lineCap = 'round'

  const style = getComputedStyle(canvas)
  const chart = chartCoordinates(width, observations, band)
  const { points, top, bottom, left, right } = chart

  ctx.lineWidth = 1
  ctx.strokeStyle = style.getPropertyValue('--line')
  drawHorizontal(ctx, left, right, bottom)
  if (band) drawBand(ctx, chart, band, style)

  const current = points.at(-1)
  if (!current) return
  ctx.strokeStyle = style.getPropertyValue('--tide')
  ctx.lineWidth = 2
  ctx.beginPath()
  trace(ctx, points)
  ctx.stroke()

  ctx.fillStyle = style.getPropertyValue('--lagoon')
  ctx.strokeStyle = style.getPropertyValue('--paper-raised')
  ctx.beginPath()
  ctx.arc(
    current.x,
    Math.max(top, Math.min(bottom, current.y)),
    5,
    0,
    Math.PI * 2,
  )
  ctx.fill()
  ctx.stroke()
}

function chartCoordinates(
  width: number,
  observations: ChartProps['observations'],
  band: CoverBand | undefined,
) {
  const first = observations[0]?.timestampSec ?? 0n
  const last = observations.at(-1)?.timestampSec ?? first
  const prices = observations.map(({ priceUsdc }) => priceUsdc)
  if (band) prices.push(band.strike, band.ceiling)
  let minimum = prices[0] ?? 0n
  let maximum = minimum
  for (const price of prices) {
    if (price < minimum) minimum = price
    if (price > maximum) maximum = price
  }
  const padding = (maximum - minimum) / 8n || 1n
  const low = minimum - padding
  const span = maximum + padding - low
  const top = insets.top
  const bottom = chartHeight - insets.bottom
  const left = insets.left
  const right = width - insets.right
  const ratio = (value: bigint, whole: bigint) =>
    Number((value * 10_000n) / whole) / 10_000
  const y = (price: bigint) =>
    bottom - ratio(price - low, span) * (bottom - top)
  const points = observations.map(({ timestampSec, priceUsdc }) => ({
    x:
      last === first
        ? right
        : left + ratio(timestampSec - first, last - first) * (right - left),
    y: y(priceUsdc),
  }))
  return { points, y, top, bottom, left, right }
}

function drawBand(
  ctx: CanvasRenderingContext2D,
  chart: ReturnType<typeof chartCoordinates>,
  band: CoverBand,
  style: CSSStyleDeclaration,
) {
  const { points, y, left, right } = chart
  const ceiling = y(band.ceiling)
  const strike = y(band.strike)
  const first = points[0]
  const last = points.at(-1)
  ctx.fillStyle = style.getPropertyValue('--foam')
  ctx.fillRect(left, ceiling, right - left, strike - ceiling)
  drawHorizontal(ctx, left, right, strike)
  drawHorizontal(ctx, left, right, ceiling)

  if (points.length < 2 || !first || !last) return
  ctx.save()
  ctx.beginPath()
  ctx.rect(left, ceiling, right - left, strike - ceiling)
  ctx.clip()
  ctx.fillStyle = style.getPropertyValue('--tide')
  ctx.globalAlpha = 0.13
  ctx.beginPath()
  trace(ctx, points)
  ctx.lineTo(last.x, strike)
  ctx.lineTo(first.x, strike)
  ctx.closePath()
  ctx.fill()
  ctx.restore()
}

function trace(ctx: CanvasRenderingContext2D, points: readonly Point[]) {
  const first = points[0]
  if (!first) return
  ctx.moveTo(first.x, first.y)
  let previous = first
  for (const point of points.slice(1)) {
    const mid = (previous.x + point.x) / 2
    ctx.bezierCurveTo(mid, previous.y, mid, point.y, point.x, point.y)
    previous = point
  }
}

function drawHorizontal(
  ctx: CanvasRenderingContext2D,
  left: number,
  right: number,
  y: number,
) {
  ctx.beginPath()
  ctx.moveTo(left, y)
  ctx.lineTo(right, y)
  ctx.stroke()
}
