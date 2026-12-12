'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import Nav from '../../components/Nav'
import { createClient } from '../../lib/supabase/client'
import { encodeConfigToQuery } from '../../lib/game/engine'
import { DEFAULT_CONFIG, type OpKey, type SessionConfig } from '../../types'
import { bandLabel, bestGameStats, isSameLocalDay, type BestGameProblem } from '../../lib/profile/format'

// ---- Types ------------------------------------------------------------------

type Profile = {
  id: string
  username: string
  avatar_url: string | null
  is_public: boolean
  created_at: string | null
}

type SessionRow = {
  id: string
  score: number
  started_at: string | null
  is_clean: boolean | null
}

type ExtProfileStats = {
  sessions_played: number
  best_score: number
  avg_score: number
  problems_played: number
  avg_latency_ms: number
  target_ms: number
  problems_per_game: number
  sessions_last_7d: number
  latency_7d_ago_ms: number | null
  form_score: number | null
  floor_score: number | null
  prev_floor_score: number | null
  warmup_score_1_3: number | null
  warmup_score_4_6: number | null
  warmup_score_7p: number | null
  fatigue_lat_q1_ms: number | null
  fatigue_lat_q2_ms: number | null
  fatigue_lat_q3_ms: number | null
  fatigue_lat_q4_ms: number | null
  mis_entry_pct: number | null
  total_keystrokes: number | null
  left_out_count: number | null
  best_session_id: string | null
  points_on_table: number | null
}

type Weakness = {
  rank: number
  op: OpKey
  band_a_min: number
  band_a_max: number
  band_b_min: number
  band_b_max: number
  avg_latency_ms: number
  sample_count: number
  improvement_pct: number | null
  baseline_avg_ms: number | null
}

type GridCell = {
  op: OpKey
  number: number
  avg_latency_ms: number
  sample_count: number
  carry_avg_ms?: number | null
  no_carry_avg_ms?: number | null
  borrow_avg_ms?: number | null
  no_borrow_avg_ms?: number | null
}

type OpStat = {
  op: OpKey
  think_p90_ms: number | null
  type_p90_ms: number | null
  carry_cost_ms: number | null
  borrow_cost_ms: number | null
  mis_entry_pct: number | null
  early_avg_ms: number | null
  current_avg_ms: number | null
}

type BestProblem = BestGameProblem

// ---- Constants --------------------------------------------------------------

const OP_SYMBOLS: Record<OpKey, string> = { add: '+', sub: '−', mul: '×', div: '÷' }
const OP_LABELS: Record<OpKey, string> = { add: 'Add', sub: 'Sub', mul: 'Mul', div: 'Div' }
const OP_COLORS: Record<OpKey, string> = {
  add: '#10b981',
  sub: '#f59e0b',
  mul: '#3b82f6',
  div: '#a855f7',
}

// ---- Helpers ----------------------------------------------------------------

function fmt(ms: number): string {
  return (ms / 1000).toFixed(2) + 's'
}

function fmtMs(ms: number): string {
  return ms >= 1000 ? (ms / 1000).toFixed(1) + 's' : ms.toFixed(0) + 'ms'
}

function latencyBg(ms: number | null | undefined): string {
  if (!ms) return 'bg-zinc-800 text-zinc-600'
  if (ms < 1500) return 'bg-emerald-700 text-emerald-100'
  if (ms < 2500) return 'bg-yellow-700 text-yellow-100'
  if (ms < 4000) return 'bg-amber-700 text-amber-100'
  return 'bg-red-800 text-red-100'
}

function buildDrillConfig(w: Weakness): SessionConfig {
  const enabled_ops = { add: false, sub: false, mul: false, div: false, [w.op]: true }
  const base = { ...DEFAULT_CONFIG, mode: 'targeted_drill' as const, enabled_ops }
  if (w.op === 'add' || w.op === 'sub') {
    return {
      ...base,
      ranges: {
        ...DEFAULT_CONFIG.ranges,
        add: { min_a: w.band_a_min, max_a: w.band_a_max, min_b: w.band_b_min, max_b: w.band_b_max },
        sub: { min_x: w.band_a_min, max_x: w.band_a_max, min_y: w.band_b_min, max_y: w.band_b_max },
      },
    }
  }
  return {
    ...base,
    ranges: {
      ...DEFAULT_CONFIG.ranges,
      mul: { min_a: w.band_a_min, max_a: w.band_a_max, min_b: w.band_b_min, max_b: w.band_b_max },
      div: { min_m: w.band_a_min, max_m: w.band_a_max, min_n: w.band_b_min, max_n: w.band_b_max },
    },
  }
}

function rollingMedian(values: number[], window: number): number[] {
  return values.map((_, i) => {
    const slice = [...values.slice(Math.max(0, i - window + 1), i + 1)].sort((a, b) => a - b)
    const mid = Math.floor(slice.length / 2)
    return slice.length % 2 === 0 ? (slice[mid - 1] + slice[mid]) / 2 : slice[mid]
  })
}

// ---- Sub-components ---------------------------------------------------------

function Card({ title, children, className = '' }: {
  title?: string
  children: React.ReactNode
  className?: string
}) {
  return (
    <div className={`bg-zinc-900 rounded-lg border border-zinc-800 p-4 ${className}`}>
      {title && <h3 className="text-xs text-zinc-500 uppercase tracking-widest mb-3">{title}</h3>}
      {children}
    </div>
  )
}

function StatCard({ label, value, sub }: { label: string; value: string | number; sub?: string }) {
  return (
    <div className="bg-zinc-900 rounded-lg border border-zinc-800 px-4 py-3">
      <p className="text-xs text-zinc-500 uppercase tracking-wider mb-1">{label}</p>
      <p className="text-white font-bold text-2xl leading-none">{value}</p>
      {sub && <p className="text-zinc-500 text-xs mt-1.5">{sub}</p>}
    </div>
  )
}

function ScoreHistoryChart({ sessions, bestScore }: { sessions: SessionRow[], bestScore?: number }) {
  const sorted = [...sessions]
    .filter(s => s.started_at)
    .sort((a, b) => a.started_at!.localeCompare(b.started_at!))

  if (sorted.length < 2) {
    return <p className="text-zinc-600 text-sm py-8 text-center">Chart appears after your second ranked game.</p>
  }

  const W = 580, H = 210
  const padL = 40, padR = 16, padT = 16, padB = 32
  const plotW = W - padL - padR
  const plotH = H - padT - padB

  const scores = sorted.map(s => s.score)
  const minScore = Math.min(...scores)
  const maxScore = Math.max(...scores)
  const scoreRange = Math.max(maxScore - minScore, 1)

  const timestamps = sorted.map(s => new Date(s.started_at!).getTime())
  const minTs = timestamps[0]
  const maxTs = timestamps[timestamps.length - 1]
  const tsRange = Math.max(maxTs - minTs, 1)

  const toX = (ts: number) => padL + ((ts - minTs) / tsRange) * plotW
  const toY = (s: number) => padT + plotH - ((s - minScore) / scoreRange) * plotH

  // Rolling 5-game median form line (clean sessions only)
  const cleanSorted = sorted.filter(s => s.is_clean === true)
  const cleanMedians = rollingMedian(cleanSorted.map(s => s.score), 5)
  const formPath = cleanSorted.length > 1
    ? cleanSorted.map((s, i) => {
        const x = toX(new Date(s.started_at!).getTime())
        const y = toY(cleanMedians[i])
        return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`
      }).join(' ')
    : null

  // Linear regression trend line over all sessions (index-based x)
  const n = sorted.length
  const sumX = (n * (n - 1)) / 2
  const sumX2 = (n * (n - 1) * (2 * n - 1)) / 6
  const sumY = scores.reduce((a, b) => a + b, 0)
  const sumXY = scores.reduce((a, s, i) => a + i * s, 0)
  const denom = n * sumX2 - sumX * sumX
  const slope = denom !== 0 ? (n * sumXY - sumX * sumY) / denom : 0
  const intercept = (sumY - slope * sumX) / n
  const trendY0 = Math.max(padT, Math.min(padT + plotH, toY(intercept)))
  const trendYn = Math.max(padT, Math.min(padT + plotH, toY(slope * (n - 1) + intercept)))
  const improving = slope > 0

  // Best score: vertical line at the last time best score was achieved
  const bestSession = bestScore != null
    ? [...sorted].reverse().find(s => s.score === bestScore)
    : null
  const bestX = bestSession ? toX(new Date(bestSession.started_at!).getTime()) : null

  const fmtDate = (ts: number) =>
    new Date(ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  const yTicks = [minScore, Math.round((minScore + maxScore) / 2), maxScore]

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full">
      {/* Grid lines */}
      {yTicks.map(v => (
        <line key={v} x1={padL} y1={toY(v)} x2={W - padR} y2={toY(v)} stroke="#27272a" strokeWidth="1" />
      ))}
      {/* Y labels */}
      {yTicks.map(v => (
        <text key={v} x={padL - 6} y={toY(v) + 4} fill="#52525b" fontSize="9" textAnchor="end" fontFamily="monospace">{v}</text>
      ))}
      {/* Best score: vertical dashed line */}
      {bestX != null && (
        <>
          <line x1={bestX} y1={padT} x2={bestX} y2={padT + plotH} stroke="#fbbf24" strokeWidth="1" strokeDasharray="4,3" opacity="0.7" />
          <text x={bestX + 3} y={padT + 10} fill="#fbbf24" fontSize="8" fontFamily="monospace" opacity="0.9">best</text>
        </>
      )}
      {/* Trend line */}
      <line
        x1={toX(minTs).toFixed(1)} y1={trendY0.toFixed(1)}
        x2={toX(maxTs).toFixed(1)} y2={trendYn.toFixed(1)}
        stroke={improving ? '#34d399' : '#f87171'}
        strokeWidth="1.5" strokeDasharray="5,4" opacity="0.65"
      />
      {/* Raw session line */}
      <path
        d={sorted.map((s, i) => {
          const x = toX(new Date(s.started_at!).getTime())
          const y = toY(s.score)
          return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`
        }).join(' ')}
        fill="none" stroke="#3f3f46" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round"
      />
      {/* Form line (rolling 5-median of clean sessions) */}
      {formPath && (
        <path d={formPath} fill="none" stroke="#60a5fa" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
      )}
      {/* Session dots: clean = white filled, quit = orange hollow */}
      {sorted.map((s, i) => {
        const x = toX(new Date(s.started_at!).getTime())
        const y = toY(s.score)
        if (s.is_clean === false) {
          return (
            <circle key={i} cx={x} cy={y} r="3.5" fill="transparent" stroke="#f97316" strokeWidth="1.5" />
          )
        }
        return (
          <circle key={i} cx={x} cy={y} r="3" fill="#e4e4e7" />
        )
      })}
      {/* X axis labels */}
      <text x={padL} y={H - 8} fill="#52525b" fontSize="9" textAnchor="start" fontFamily="monospace">{fmtDate(minTs)}</text>
      <text x={W - padR} y={H - 8} fill="#52525b" fontSize="9" textAnchor="end" fontFamily="monospace">{fmtDate(maxTs)}</text>
      {/* Legend */}
      <line x1={padL} y1={padT + 8} x2={padL + 14} y2={padT + 8} stroke="#60a5fa" strokeWidth="2.5" />
      <text x={padL + 18} y={padT + 12} fill="#60a5fa" fontSize="9" fontFamily="monospace">form</text>
      <line x1={padL + 54} y1={padT + 8} x2={padL + 68} y2={padT + 8} stroke={improving ? '#34d399' : '#f87171'} strokeWidth="1.5" strokeDasharray="4,3" />
      <text x={padL + 72} y={padT + 12} fill={improving ? '#34d399' : '#f87171'} fontSize="9" fontFamily="monospace">trend</text>
    </svg>
  )
}

function WeakSpotsHeatmap({ grid }: { grid: GridCell[] }) {
  const NUMBERS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]
  const GRID_OPS: OpKey[] = ['mul', 'add', 'sub', 'div']
  const [hovered, setHovered] = useState<GridCell | null>(null)

  const cellMap = new Map<string, GridCell>()
  grid.forEach(c => cellMap.set(`${c.op}-${c.number}`, c))

  if (grid.length === 0) {
    return <p className="text-zinc-600 text-sm">No heatmap data yet. Play more ranked games.</p>
  }

  return (
    <div>
      {/* ops as rows, numbers 2-12 as columns — fills the box horizontally */}
      <table className="w-full text-xs font-mono border-collapse">
        <thead>
          <tr>
            <th className="w-8 pb-1" />
            {NUMBERS.map(n => (
              <th key={n} className="text-zinc-500 pb-1 font-normal text-center">{n}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {GRID_OPS.map(op => (
            <tr key={op}>
              <td className="text-zinc-400 pr-2 py-0.5 font-bold text-sm text-center">{OP_SYMBOLS[op]}</td>
              {NUMBERS.map(n => {
                const cell = cellMap.get(`${op}-${n}`)
                return (
                  <td
                    key={n}
                    className={`py-1.5 text-center cursor-default select-none rounded-sm ${latencyBg(cell?.avg_latency_ms)}`}
                    title={cell ? `${OP_LABELS[op]} ${n}: ${fmt(cell.avg_latency_ms)} (n=${cell.sample_count})` : 'No data'}
                    onMouseEnter={() => { if (cell) setHovered(cell) }}
                    onMouseLeave={() => setHovered(null)}
                  >
                    {cell ? fmtMs(cell.avg_latency_ms) : <span className="opacity-20">·</span>}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {/* Color scale legend */}
      <div className="flex gap-3 mt-3 text-xs text-zinc-500">
        <span className="flex items-center gap-1"><span className="inline-block w-3 h-3 rounded-sm bg-emerald-700" /> &lt;1.5s</span>
        <span className="flex items-center gap-1"><span className="inline-block w-3 h-3 rounded-sm bg-yellow-700" /> &lt;2.5s</span>
        <span className="flex items-center gap-1"><span className="inline-block w-3 h-3 rounded-sm bg-amber-700" /> &lt;4s</span>
        <span className="flex items-center gap-1"><span className="inline-block w-3 h-3 rounded-sm bg-red-800" /> 4s+</span>
      </div>
      {hovered && (() => {
        const isSub = hovered.op === 'sub'
        const withC = isSub ? hovered.borrow_avg_ms : hovered.carry_avg_ms
        const noC = isSub ? hovered.no_borrow_avg_ms : hovered.no_carry_avg_ms
        const cWord = isSub ? 'borrow' : 'carry'
        if (withC == null && noC == null) return null
        return (
          <div className="mt-2 text-xs text-zinc-400 bg-zinc-800 rounded px-3 py-2">
            {OP_LABELS[hovered.op]} {hovered.number}
            {withC != null && <> · {cWord} {fmtMs(withC)}</>}
            {noC != null && <> · no-{cWord} {fmtMs(noC)}</>}
          </div>
        )
      })()}
    </div>
  )
}

function BestGameChart({ problems }: { problems: BestProblem[] }) {
  const { solved, avgMs } = bestGameStats(problems)
  if (solved.length === 0 || avgMs == null) return null

  const W = 580, H = 160
  const padL = 48, padR = 16, padT = 12, padB = 28
  const plotW = W - padL - padR
  const plotH = H - padT - padB

  const maxLatency = Math.max(...solved.map(p => p.latency_ms as number), 1)
  const avg = avgMs
  const barW = plotW / solved.length
  const avgY = padT + plotH - (avg / maxLatency) * plotH

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full">
      <line x1={padL} y1={avgY} x2={W - padR} y2={avgY} stroke="#52525b" strokeWidth="1" strokeDasharray="3,2" />
      <text x={padL - 4} y={avgY + 4} fill="#52525b" fontSize="9" textAnchor="end" fontFamily="monospace">{fmtMs(avg)}</text>
      {solved.map((p, i) => {
        const x = padL + i * barW
        const barH = ((p.latency_ms as number) / maxLatency) * plotH
        const y = padT + plotH - barH
        return (
          <rect key={i} x={x + 0.5} y={y} width={Math.max(barW - 1, 0.5)} height={barH} fill={OP_COLORS[p.op]} opacity={0.8} />
        )
      })}
      <text x={padL - 6} y={padT + 4} fill="#52525b" fontSize="9" textAnchor="end" fontFamily="monospace">{fmtMs(maxLatency)}</text>
      <text x={padL - 6} y={padT + plotH + 4} fill="#52525b" fontSize="9" textAnchor="end" fontFamily="monospace">0</text>
      {(['add', 'mul', 'sub', 'div'] as OpKey[]).map((op, i) => (
        <g key={op} transform={`translate(${padL + i * 54},${H - 8})`}>
          <rect x="0" y="-7" width="8" height="8" fill={OP_COLORS[op]} opacity={0.8} />
          <text x="11" y="0" fill="#71717a" fontSize="9" fontFamily="monospace">{OP_LABELS[op]}</text>
        </g>
      ))}
    </svg>
  )
}

// ---- Main page --------------------------------------------------------------

export default function ProfilePage() {
  const router = useRouter()
  const [profile, setProfile] = useState<Profile | null>(null)
  const [sessions, setSessions] = useState<SessionRow[]>([])
  const [stats, setStats] = useState<ExtProfileStats | null>(null)
  const [weaknesses, setWeaknesses] = useState<Weakness[]>([])
  const [grid, setGrid] = useState<GridCell[]>([])
  const [opStats, setOpStats] = useState<OpStat[]>([])
  const [bestProblems, setBestProblems] = useState<BestProblem[]>([])
  const [rank, setRank] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)
  const [pageError, setPageError] = useState<string | null>(null)
  const [toggling, setToggling] = useState(false)
  const [toggleError, setToggleError] = useState<string | null>(null)

  useEffect(() => {
    const supabase = createClient()

    async function load() {
      try {
        const { data: { session } } = await supabase.auth.getSession()
        if (!session || session.user.is_anonymous) { router.replace('/auth'); return }

        const userId = session.user.id

        const [
          { data: profileData, error: profileError },
          { data: sessionsData },
          { data: statsData },
          { data: weaknessData },
          { data: gridData },
          { data: opStatsData },
          { data: lbData },
        ] = await Promise.all([
          supabase
            .from('profiles')
            .select('id, username, avatar_url, is_public, created_at')
            .eq('id', userId)
            .single(),
          supabase
            .from('sessions')
            .select('id, score, started_at, is_clean')
            .eq('user_id', userId)
            .eq('mode', 'ranked')
            .order('started_at', { ascending: false })
            .limit(300),
          supabase
            .from('profile_stats')
            .select([
              'sessions_played', 'best_score', 'avg_score', 'problems_played',
              'avg_latency_ms', 'target_ms', 'problems_per_game', 'sessions_last_7d', 'latency_7d_ago_ms',
              'form_score', 'floor_score', 'prev_floor_score',
              'warmup_score_1_3', 'warmup_score_4_6', 'warmup_score_7p',
              'fatigue_lat_q1_ms', 'fatigue_lat_q2_ms', 'fatigue_lat_q3_ms', 'fatigue_lat_q4_ms',
              'mis_entry_pct', 'total_keystrokes', 'left_out_count', 'best_session_id', 'points_on_table',
            ].join(', '))
            .eq('user_id', userId)
            .maybeSingle(),
          supabase
            .from('user_weaknesses')
            .select('rank, op, band_a_min, band_a_max, band_b_min, band_b_max, avg_latency_ms, sample_count, improvement_pct, baseline_avg_ms')
            .eq('user_id', userId)
            .order('rank', { ascending: true })
            .limit(4),
          supabase
            .from('number_grid_stats')
            .select('grid')
            .eq('user_id', userId)
            .maybeSingle(),
          supabase
            .from('op_stats')
            .select('op, think_p90_ms, type_p90_ms, carry_cost_ms, borrow_cost_ms, mis_entry_pct, early_avg_ms, current_avg_ms')
            .eq('user_id', userId),
          supabase.rpc('get_leaderboard', { p_period: 'alltime', p_limit: 200 }),
        ])

        if (profileError) { setPageError('Failed to load profile.'); return }
        if (!profileData?.username) { router.replace('/register'); return }

        setProfile(profileData as Profile)
        setSessions((sessionsData ?? []) as SessionRow[])
        if (statsData) setStats(statsData as unknown as ExtProfileStats)
        setWeaknesses((weaknessData ?? []) as Weakness[])
        setGrid(((gridData as { grid?: GridCell[] } | null)?.grid ?? []) as GridCell[])
        setOpStats((opStatsData ?? []) as OpStat[])

        if (lbData && profileData.username) {
          const idx = (lbData as Array<{ username: string }>)
            .findIndex(r => r.username === profileData.username)
          if (idx !== -1) setRank(idx + 1)
        }

        const bestSid = (statsData as unknown as ExtProfileStats | null)?.best_session_id
        if (bestSid) {
          const { data: bp } = await supabase
            .from('problems')
            .select('seq, latency_ms, solved_ms, op, a, b, answer')
            .eq('session_id', bestSid)
            .order('seq', { ascending: true })
          setBestProblems((bp ?? []) as BestProblem[])
        }
      } catch (err) {
        console.error('[profile] load failed:', err)
        setPageError('Something went wrong loading your profile.')
      } finally {
        setLoading(false)
      }
    }

    load()
  }, [])

  async function togglePublic() {
    if (!profile || toggling) return
    setToggleError(null)
    setToggling(true)
    const supabase = createClient()
    const next = !profile.is_public
    const { error } = await supabase.from('profiles').update({ is_public: next }).eq('id', profile.id)
    if (!error) setProfile({ ...profile, is_public: next })
    else setToggleError('Failed to save.')
    setToggling(false)
  }

  if (loading || (pageError && !profile)) {
    return (
      <div className="min-h-screen bg-zinc-950 text-white font-mono">
        <Nav />
        <div className="flex items-center justify-center h-64">
          {pageError
            ? <p className="text-red-400 text-sm">{pageError}</p>
            : <p className="text-zinc-500 text-sm">Loading…</p>
          }
        </div>
      </div>
    )
  }

  if (!profile) return null

  const recentRuns = [...sessions]
    .sort((a, b) => (b.started_at ?? '').localeCompare(a.started_at ?? ''))
    .slice(0, 15)

  const sinceYear = profile.created_at ? new Date(profile.created_at).getFullYear() : null
  const sortedWeaknesses = [...weaknesses].sort((a, b) => a.rank - b.rank)

  const plannerSteps: Array<{ label: string; detail: string; action?: () => void; actionLabel?: string }> = [
    { label: 'Warm up', detail: 'Play 1 ranked game to get in the zone.' },
  ]
  if (sortedWeaknesses[0]) {
    const w = sortedWeaknesses[0]
    plannerSteps.push({
      label: `Drill ${OP_LABELS[w.op]}`,
      detail: `${bandLabel(w, OP_SYMBOLS)} · avg ${fmt(w.avg_latency_ms)}`,
      action: () => router.push(`/drill?config=${encodeConfigToQuery(buildDrillConfig(w))}`),
      actionLabel: 'Drill',
    })
  }
  if (sortedWeaknesses[1]) {
    const w = sortedWeaknesses[1]
    plannerSteps.push({
      label: `Drill ${OP_LABELS[w.op]}`,
      detail: `${bandLabel(w, OP_SYMBOLS)} · avg ${fmt(w.avg_latency_ms)}`,
      action: () => router.push(`/drill?config=${encodeConfigToQuery(buildDrillConfig(w))}`),
      actionLabel: 'Drill',
    })
  }
  plannerSteps.push({ label: 'Play ranked', detail: 'Cash in your drill work. Aim to beat your form score.' })
  plannerSteps.push({ label: 'Review', detail: 'Check your form score. Did it move?' })

  return (
    <div className="min-h-screen bg-zinc-950 text-white font-mono">
      <Nav />
      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-6">

        {/* Header */}
        <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4">
          <div className="flex items-center gap-4 flex-1 min-w-0">
            {profile.avatar_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={profile.avatar_url}
                alt={profile.username}
                className="w-16 h-16 rounded-full object-cover border border-zinc-700 shrink-0"
              />
            ) : (
              <div className="w-16 h-16 rounded-full bg-zinc-900 border border-zinc-700 flex items-center justify-center text-zinc-600 text-xs shrink-0">
                photo
              </div>
            )}
            <div className="min-w-0">
              <h1 className="text-2xl font-bold truncate">{profile.username}</h1>
              <p className="text-zinc-500 text-sm mt-0.5">
                {sinceYear ? `Since ${sinceYear}` : ''}
                {sessions.length > 0 ? ` · ${sessions.length} sessions` : ''}
                {rank ? ` · #${rank} on the board` : ''}
              </p>
            </div>
          </div>
          <div className="flex gap-2 w-full sm:w-auto shrink-0">
            {sortedWeaknesses[0] && (
              <button
                onClick={() => router.push(`/drill?config=${encodeConfigToQuery(buildDrillConfig(sortedWeaknesses[0]))}`)}
                className="flex-1 sm:flex-none px-4 py-2 rounded font-mono font-bold text-sm bg-zinc-700 hover:bg-zinc-600 text-white transition-colors"
              >
                Drill weakest
              </button>
            )}
            <button
              onClick={() => router.push('/play')}
              className="flex-1 sm:flex-none px-4 py-2 rounded font-mono font-bold text-sm bg-zinc-100 hover:bg-white text-black transition-colors"
            >
              Play ranked
            </button>
          </div>
        </div>

        {/* Stats bar */}
        {stats && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            <StatCard label="Best" value={stats.best_score} sub={sessions.length === 1 && isSameLocalDay(sessions[0].started_at) ? 'today' : undefined} />
            <StatCard label="Ranked Runs" value={sessions.length} sub={sessions.length < 5 ? `of 5 to unlock stats` : undefined} />
            <StatCard
              label="Form"
              value={stats.form_score != null ? Math.round(stats.form_score) : '—'}
              sub={stats.form_score != null ? '5-game median' : 'after 5 runs'}
            />
            <StatCard
              label="Floor"
              value={stats.floor_score != null ? Math.round(stats.floor_score) : '—'}
              sub={stats.floor_score != null
                ? (stats.prev_floor_score != null ? `was ${Math.round(stats.prev_floor_score)}` : 'worst of last 10')
                : 'after 10 runs'}
            />
            <StatCard
              label="On the Table"
              value={stats.points_on_table != null ? `+${stats.points_on_table.toFixed(1)}` : '—'}
              sub={stats.points_on_table != null ? 'pts/game potential' : 'after 5 runs'}
            />
          </div>
        )}

        {/* Getting started progress (new players only) */}
        {sessions.length < 5 && (
          <div className="bg-zinc-900 border border-zinc-800 rounded-lg px-5 py-4 flex items-center gap-4">
            <div className="flex-1 min-w-0">
              <p className="text-sm text-white font-semibold mb-2">Getting started</p>
              <div className="flex gap-1.5 mb-2">
                {Array.from({ length: 5 }).map((_, i) => (
                  <div
                    key={i}
                    className={`h-1.5 flex-1 rounded-full transition-colors ${i < sessions.length ? 'bg-emerald-500' : 'bg-zinc-700'}`}
                  />
                ))}
              </div>
              <p className="text-xs text-zinc-500">
                {5 - sessions.length} more run{5 - sessions.length !== 1 ? 's' : ''} · about {(5 - sessions.length) * 2} min
              </p>
            </div>
            <button
              onClick={() => router.push('/play')}
              className="shrink-0 px-4 py-2 rounded font-mono font-bold text-sm text-orange-400 hover:text-orange-300 transition-colors border border-zinc-700 hover:border-zinc-600"
            >
              Play run {sessions.length + 1}
            </button>
          </div>
        )}

        {/* Score history + Recent runs */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2">
            <Card title="Score History">
              <ScoreHistoryChart sessions={sessions} bestScore={stats?.best_score} />
              <div className="mt-2 flex gap-4 text-xs text-zinc-500">
                <span className="flex items-center gap-1.5">
                  <span className="inline-block w-2.5 h-2.5 rounded-full bg-zinc-200" /> clean
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="inline-block w-2.5 h-2.5 rounded-full border border-zinc-500" style={{ background: '#09090b' }} /> quit
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="inline-block w-4 h-0.5 bg-blue-400 rounded" /> form
                </span>
              </div>
            </Card>
          </div>
          <Card title="Recent Runs">
            {recentRuns.length === 0 ? (
              <p className="text-zinc-600 text-sm">No ranked games yet.</p>
            ) : (
              <div className="space-y-1.5">
                {recentRuns.map(s => {
                  const d = s.started_at ? new Date(s.started_at) : null
                  const now = new Date()
                  const isToday = d ? d.toDateString() === now.toDateString() : false
                  const timeLabel = d
                    ? isToday
                      ? `today ${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')}`
                      : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
                    : '—'
                  return (
                    <div key={s.id} className="flex items-center gap-2 text-sm">
                      <span className="text-zinc-500 text-xs flex-1 truncate">{timeLabel}</span>
                      <span className="text-white font-bold w-7 text-right shrink-0">{s.score}</span>
                      {s.score === stats?.best_score && (
                        <span className="text-xs text-emerald-300 bg-emerald-900/40 px-1.5 py-0.5 rounded shrink-0">BEST</span>
                      )}
                      {s.is_clean === false && (
                        <span className="text-xs text-zinc-500 bg-zinc-800 px-1.5 py-0.5 rounded shrink-0">quit</span>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </Card>
        </div>

        {/* Weak spots + Drill next */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Card title="Weak Spots">
            <WeakSpotsHeatmap grid={grid} />
          </Card>
          <Card title="Drill Next">
            {weaknesses.length === 0 ? (
              <p className="text-zinc-600 text-sm">Unlock with more ranked games.</p>
            ) : (
              <div className="space-y-2">
                {sortedWeaknesses.map(w => {
                  const faster = w.improvement_pct != null && w.improvement_pct > 1
                  const slower = w.improvement_pct != null && w.improvement_pct < -1
                  return (
                    <div key={w.rank} className="flex items-center gap-3 p-2.5 bg-zinc-800 rounded-lg">
                      <span className="text-zinc-500 text-xs w-4 shrink-0">#{w.rank}</span>
                      <span className="text-zinc-200 text-lg font-bold w-5 text-center shrink-0">{OP_SYMBOLS[w.op]}</span>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm text-white">{bandLabel(w, OP_SYMBOLS)}</p>
                        <p className="text-xs text-zinc-500 mt-0.5">
                          {fmt(w.avg_latency_ms)} avg
                          {w.baseline_avg_ms != null && w.improvement_pct != null && (
                            <span className={`ml-1.5 ${faster ? 'text-emerald-400' : slower ? 'text-amber-500' : 'text-zinc-500'}`}>
                              {faster ? `↓${Math.round(w.improvement_pct)}%` : slower ? `↑${Math.round(Math.abs(w.improvement_pct))}% slower` : 'flat'}
                            </span>
                          )}
                        </p>
                      </div>
                      <button
                        onClick={() => router.push(`/drill?config=${encodeConfigToQuery(buildDrillConfig(w))}`)}
                        className="px-3 py-1 rounded text-xs font-mono bg-zinc-100 hover:bg-white text-black transition-colors shrink-0"
                      >
                        Drill
                      </button>
                    </div>
                  )
                })}
                {Array.from({ length: Math.max(0, 4 - weaknesses.length) }).map((_, i) => (
                  <div key={i} className="flex items-center gap-3 p-2.5 bg-zinc-800/40 rounded-lg">
                    <span className="text-zinc-700 text-xs w-4">#{weaknesses.length + i + 1}</span>
                    <span className="text-zinc-700 text-sm">Unlock with more games</span>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>

        {/* Analytics row 1 */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <Card title="Did the Drill Work?">
            {weaknesses.filter(w => w.baseline_avg_ms != null).length === 0 ? (
              <p className="text-zinc-600 text-sm">Drill data appears after your first drill session.</p>
            ) : (
              <div className="space-y-3">
                {weaknesses.filter(w => w.baseline_avg_ms != null).map(w => {
                  const imp = w.improvement_pct ?? 0
                  const faster = imp > 1
                  const slower = imp < -1
                  return (
                    <div key={w.rank}>
                      <div className="flex justify-between text-xs mb-1">
                        <span className="text-zinc-300">{bandLabel(w, OP_SYMBOLS)}</span>
                        <span className={faster ? 'text-emerald-400' : slower ? 'text-amber-500' : 'text-zinc-500'}>
                          {faster ? `↓${Math.round(imp)}%` : slower ? `↑${Math.round(Math.abs(imp))}% slower` : 'flat'}
                        </span>
                      </div>
                      <div className="flex gap-2 items-center text-xs text-zinc-400">
                        <span>{fmt(w.baseline_avg_ms!)}</span>
                        <span className="text-zinc-700">→</span>
                        <span className={faster ? 'text-emerald-400' : slower ? 'text-amber-400' : 'text-zinc-300'}>
                          {fmt(w.avg_latency_ms)}
                        </span>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </Card>

          <Card title="Where the Time Goes">
            {opStats.length === 0 ? (
              <p className="text-zinc-600 text-sm">No op data yet.</p>
            ) : (
              <div className="space-y-2.5">
                {opStats.map(op => {
                  const think = op.think_p90_ms ?? 0
                  const type = op.type_p90_ms ?? 0
                  const total = Math.max(think + type, 1)
                  const maxTotal = Math.max(...opStats.map(o => (o.think_p90_ms ?? 0) + (o.type_p90_ms ?? 0)), 1)
                  const widthPct = (total / maxTotal) * 100
                  return (
                    <div key={op.op}>
                      <div className="flex justify-between text-xs text-zinc-400 mb-0.5">
                        <span>{OP_LABELS[op.op]}</span>
                        <span>{fmtMs(think + type)}</span>
                      </div>
                      <div className="h-3 bg-zinc-800 rounded overflow-hidden">
                        <div className="h-full flex" style={{ width: `${widthPct}%` }}>
                          {think > 0 && (
                            <div
                              className="bg-blue-700 h-full"
                              style={{ width: `${(think / total) * 100}%` }}
                              title={`Think p90: ${fmtMs(think)}`}
                            />
                          )}
                          {type > 0 && (
                            <div
                              className="bg-blue-400 h-full"
                              style={{ width: `${(type / total) * 100}%` }}
                              title={`Type p90: ${fmtMs(type)}`}
                            />
                          )}
                        </div>
                      </div>
                    </div>
                  )
                })}
                <p className="text-xs text-zinc-600">Total = p90 think + p90 type, summed separately.</p>
                <div className="flex gap-3 text-xs text-zinc-600 mt-1">
                  <span className="flex items-center gap-1">
                    <span className="inline-block w-2.5 h-2.5 bg-blue-700 rounded-sm" /> think p90
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="inline-block w-2.5 h-2.5 bg-blue-400 rounded-sm" /> type p90
                  </span>
                </div>
              </div>
            )}
          </Card>

          <Card title="Mis-Entries">
            {opStats.length === 0 ? (
              <p className="text-zinc-600 text-sm">No data yet.</p>
            ) : (
              <div className="space-y-2.5">
                {opStats.map(op => {
                  const pct = op.mis_entry_pct ?? 0
                  return (
                    <div key={op.op}>
                      <div className="flex justify-between text-xs text-zinc-400 mb-0.5">
                        <span>{OP_LABELS[op.op]}</span>
                        <span className={pct > 15 ? 'text-amber-400' : 'text-zinc-400'}>{pct.toFixed(1)}%</span>
                      </div>
                      <div className="h-2 bg-zinc-800 rounded overflow-hidden">
                        <div
                          className={`h-full rounded ${pct > 15 ? 'bg-amber-600' : 'bg-zinc-500'}`}
                          style={{ width: `${Math.min(pct, 100)}%` }}
                        />
                      </div>
                    </div>
                  )
                })}
                {stats?.mis_entry_pct != null && (
                  <p className="text-xs text-zinc-500 mt-2">Overall: {stats.mis_entry_pct.toFixed(1)}%</p>
                )}
              </div>
            )}
          </Card>
        </div>

        {/* Analytics row 2 */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <Card title="Improving">
            {opStats.filter(op => op.early_avg_ms != null && op.current_avg_ms != null).length === 0 ? (
              <p className="text-zinc-600 text-sm">Needs more sessions to compare early vs recent.</p>
            ) : (
              <div className="space-y-3">
                {opStats
                  .filter(op => op.early_avg_ms != null && op.current_avg_ms != null)
                  .map(op => {
                    const early = op.early_avg_ms!
                    const current = op.current_avg_ms!
                    const pct = early > 0 ? ((early - current) / early) * 100 : 0
                    const improved = pct > 5
                    const regressed = pct < -5
                    return (
                      <div key={op.op}>
                        <div className="flex justify-between text-xs mb-1">
                          <span className="text-zinc-300">{OP_LABELS[op.op]}</span>
                          <span className={improved ? 'text-emerald-400' : regressed ? 'text-amber-500' : 'text-zinc-500'}>
                            {improved ? `↓${Math.abs(pct).toFixed(0)}%` : regressed ? `↑${Math.abs(pct).toFixed(0)}%` : 'flat'}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 text-xs">
                          <span className="text-zinc-500">{fmtMs(early)}</span>
                          <span className="text-zinc-700">→</span>
                          <span className={improved ? 'text-emerald-400' : regressed ? 'text-amber-400' : 'text-zinc-300'}>
                            {fmtMs(current)}
                          </span>
                        </div>
                      </div>
                    )
                  })}
              </div>
            )}
          </Card>

          <Card title="Warm-Up">
            {!stats?.warmup_score_1_3 ? (
              <p className="text-zinc-600 text-sm">No warmup data yet.</p>
            ) : (() => {
              const items = [
                { label: 'Game 1–3', val: stats.warmup_score_1_3 },
                { label: 'Game 4–6', val: stats.warmup_score_4_6 },
                { label: 'Game 7+', val: stats.warmup_score_7p },
              ].filter(item => item.val != null)
              const maxVal = Math.max(...items.map(it => it.val ?? 0), 1)
              return (
                <div>
                  <div className="space-y-2">
                    {items.map(item => (
                      <div key={item.label}>
                        <div className="flex justify-between text-xs text-zinc-400 mb-0.5">
                          <span>{item.label}</span>
                          <span className="text-white">{(item.val ?? 0).toFixed(0)}</span>
                        </div>
                        <div className="h-2 bg-zinc-800 rounded overflow-hidden">
                          <div
                            className="h-full bg-indigo-600 rounded"
                            style={{ width: `${((item.val ?? 0) / maxVal) * 100}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                  <p className="text-xs text-zinc-600 mt-2">Avg score by run-of-day</p>
                </div>
              )
            })()}
          </Card>

          <Card title="Fatigue">
            {!stats?.fatigue_lat_q1_ms ? (
              <p className="text-zinc-600 text-sm">No fatigue data yet.</p>
            ) : (() => {
              const items = [
                { label: '0–30s', val: stats.fatigue_lat_q1_ms },
                { label: '30–60s', val: stats.fatigue_lat_q2_ms },
                { label: '60–90s', val: stats.fatigue_lat_q3_ms },
                { label: '90s+', val: stats.fatigue_lat_q4_ms },
              ].filter(item => item.val != null)
              const maxVal = Math.max(...items.map(it => it.val ?? 0), 1)
              return (
                <div>
                  <div className="space-y-2">
                    {items.map(item => (
                      <div key={item.label}>
                        <div className="flex justify-between text-xs text-zinc-400 mb-0.5">
                          <span>{item.label}</span>
                          <span className="text-white">{fmtMs(item.val ?? 0)}</span>
                        </div>
                        <div className="h-2 bg-zinc-800 rounded overflow-hidden">
                          <div
                            className={`h-full rounded ${(item.val ?? 0) / maxVal > 0.85 ? 'bg-amber-600' : 'bg-teal-600'}`}
                            style={{ width: `${((item.val ?? 0) / maxVal) * 100}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                  <p className="text-xs text-zinc-600 mt-2">Median latency by game-time bracket</p>
                </div>
              )
            })()}
          </Card>
        </div>

        {/* Best game */}
        {bestGameStats(bestProblems).solvedCount > 0 && (
          <Card title={`Best Game · ${stats?.best_score ?? '?'} pts`}>
            <BestGameChart problems={bestProblems} />
            <p className="text-xs text-zinc-500 mt-2 text-center">{bestGameStats(bestProblems).solvedCount} problems solved</p>
          </Card>
        )}

        {/* Next session planner */}
        <Card title="Next Session Plan">
          <div className="space-y-2">
            {plannerSteps.map((step, i) => (
              <div key={i} className="flex items-start gap-3 py-1">
                <span className="text-zinc-600 text-sm w-5 shrink-0 pt-0.5">{i + 1}.</span>
                <div className="flex-1 min-w-0">
                  <span className="text-white text-sm">{step.label}</span>
                  <span className="text-zinc-500 text-xs ml-2">{step.detail}</span>
                </div>
                {step.action && (
                  <button
                    onClick={step.action}
                    className="px-3 py-0.5 rounded text-xs font-mono bg-zinc-700 hover:bg-zinc-600 text-white transition-colors shrink-0"
                  >
                    {step.actionLabel}
                  </button>
                )}
              </div>
            ))}
          </div>
        </Card>

        {/* Footer */}
        <div className="border-t border-zinc-800 pt-4 pb-8">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
            <div className="text-xs text-zinc-500 flex flex-wrap gap-x-4 gap-y-1">
              {stats?.problems_played != null && (
                <span>{stats.problems_played.toLocaleString()} problems in stats</span>
              )}
              {stats?.total_keystrokes != null && (
                <span>{stats.total_keystrokes.toLocaleString()} keystrokes</span>
              )}
              {stats?.left_out_count != null && stats.left_out_count > 0 && (
                <span>{stats.left_out_count} quit early</span>
              )}
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <div>
                <p className="text-sm text-white">Show on leaderboard</p>
                {toggleError && <p className="text-red-400 text-xs mt-0.5">{toggleError}</p>}
              </div>
              <button
                onClick={togglePublic}
                disabled={toggling}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors disabled:opacity-40 ${
                  profile.is_public ? 'bg-zinc-200' : 'bg-zinc-700'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 rounded-full bg-black transition-transform ${
                    profile.is_public ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
          </div>
        </div>

      </main>
    </div>
  )
}
