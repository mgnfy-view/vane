'use client'

import { type ReactNode, useEffect, useRef } from 'react'

/** One reported index observation in Unix seconds and USDC base units per million tokens. */
type ChartObservation = {
  readonly timestampSec: bigint
  readonly priceUsdc: bigint
}

import { price } from '../lib/format'

type Point = { readonly x: number; readonly y: number }
type ChartProps = {
  readonly observations: readonly ChartObservation[]
  readonly strikes: readonly bigint[]
  readonly covered: readonly [bigint, bigint] | undefined
  readonly description: string
}

const chartHeight = 168
const insets = { top: 16, right: 16, bottom: 16, left: 8 }

/** Plot the effective price between feed observations using the brand's chart tokens. */
export function PriceChart({
  observations,
  strikes,
  covered,
  description,
}: ChartProps): ReactNode {
  const element = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = element.current
    if (!canvas || !observations.length) return
    const draw = () => renderChart(canvas, observations, strikes, covered)
    const resize = new ResizeObserver(draw)
    resize.observe(canvas)
    draw()
    return () => resize.disconnect()
  }, [observations, strikes, covered])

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
  strikes: readonly bigint[],
  covered: ChartProps['covered'],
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
  const chart = chartCoordinates(width, observations, strikes, covered)
  const { points, top, bottom, left, right } = chart

  if (covered) {
    ctx.fillStyle = style.getPropertyValue('--foam')
    ctx.fillRect(
      left,
      chart.y(covered[1]),
      right - left,
      chart.y(covered[0]) - chart.y(covered[1]),
    )
  }
  ctx.font = '13px "IBM Plex Mono", monospace'
  let previousLabel = -Infinity
  for (const strike of strikes) {
    const y = chart.y(strike)
    ctx.strokeStyle = style.getPropertyValue('--line')
    drawHorizontal(ctx, left, right, y)
    if (y - previousLabel >= 16) {
      ctx.fillStyle = style.getPropertyValue('--ink-muted')
      ctx.fillText('strike ' + price(strike), left + 4, y - 3)
      previousLabel = y
    }
  }
  ctx.lineWidth = 1
  ctx.strokeStyle = style.getPropertyValue('--line')
  drawHorizontal(ctx, left, right, bottom)

  const current = points.at(-1)
  if (!current) return
  ctx.strokeStyle = style.getPropertyValue('--tide')
  ctx.lineWidth = 2
  ctx.beginPath()
  trace(ctx, points)
  ctx.stroke()

  ctx.fillStyle = style.getPropertyValue('--lagoon-deep')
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
  strikes: readonly bigint[],
  covered: ChartProps['covered'],
) {
  const first = observations[0]?.timestampSec ?? 0n
  const last = observations.at(-1)?.timestampSec ?? first
  const prices = observations.map(({ priceUsdc }) => priceUsdc)
  prices.push(...strikes, ...(covered ?? []))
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
  return { points, top, bottom, left, right, y }
}

function trace(ctx: CanvasRenderingContext2D, points: readonly Point[]) {
  const first = points[0]
  if (!first) return
  ctx.moveTo(first.x, first.y)
  let previous = first
  for (const point of points.slice(1)) {
    ctx.lineTo(point.x, previous.y)
    ctx.lineTo(point.x, point.y)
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
