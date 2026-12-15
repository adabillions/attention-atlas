'use strict'
const $ = (s) => document.querySelector(s),
  all = (s) => [...document.querySelectorAll(s)]

const utc = (value) => new Date(value + 'T00:00:00Z')
const longDate = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
})
const percent = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 })
const dayMs = 86400000
const byId = (id) => document.getElementById(id)
const dateInput = byId('selected-date'),
  topicInput = byId('topic-filter')
function textTag(tag, text) {
  const el = document.createElement(tag)
  el.textContent = text
  return el
}
function initialize(archive) {
  if (archive?.version !== 1 || !Array.isArray(archive.topics) || !Array.isArray(archive.days))
    throw Error('Unexpected archive format')
  const { days, topics } = archive
  if (!days.length || !topics.length) {
    $('#status').textContent =
      'The archive has no complete days yet. Check again after the next daily update.'
    $('#status').hidden = false
    return
  }
  if (
    topics.length > 6 ||
    !topics.every(
      (t) =>
        typeof t.label === 'string' &&
        typeof t.title === 'string' &&
        typeof t.id === 'string' &&
        /^[a-z0-9-]+$/i.test(t.id),
    ) ||
    new Set(topics.map((t) => t.id)).size !== topics.length ||
    !days.every(
      (d, i) =>
        /^\d{4}-\d{2}-\d{2}$/.test(d.date) &&
        Number.isFinite(+utc(d.date)) &&
        utc(d.date).toISOString().slice(0, 10) === d.date &&
        (!i || days[i - 1].date < d.date) &&
        topics.every((t) => Number.isSafeInteger(d.views?.[t.id]) && d.views[t.id] >= 0),
    )
  )
    throw Error('Invalid archive observations')
  const start = days[0].date,
    last = days.at(-1).date
  const colors = ['#fa4c27', '#e1a316', '#7652b5', '#127498', '#2447ca', '#078269']
  const series = topics.map((t, i) => ({ ...t, color: colors[i] }))
  const fmt = (n) => n.toLocaleString('en-US'),
    dateObj = (s) => new Date(s + 'T00:00:00Z')
  const dateFmt = (iso, year = true) =>
    dateObj(iso).toLocaleDateString('en-GB', {
      timeZone: 'UTC',
      day: 'numeric',
      month: 'short',
      year: year ? 'numeric' : undefined,
    })
  const periodName = (a, b) => dateFmt(a, a.slice(0, 4) !== b.slice(0, 4)) + ' – ' + dateFmt(b)
  const DEG = Math.PI / 180
  const xy = (rad, angle) =>
    [rad * Math.sin(angle * DEG), -rad * Math.cos(angle * DEG)].map((n) => Number(n.toFixed(2)))
  const sector = (inner, outer, a, b) =>
    'M' +
    xy(inner, a) +
    'L' +
    xy(outer, a) +
    ' A' +
    outer +
    ' ' +
    outer +
    ' 0 ' +
    (b - a > 180 ? 1 : 0) +
    ' 1 ' +
    xy(outer, b) +
    'L' +
    xy(inner, b) +
    ' A' +
    inner +
    ' ' +
    inner +
    ' 0 ' +
    (b - a > 180 ? 1 : 0) +
    ' 0 ' +
    xy(inner, a) +
    'Z'
  const line = (inner, outer, a, kind = 'tick') => {
    const [x, y] = xy(inner, a),
      [x2, y2] = xy(outer, a)
    return '<path class="' + kind + '" d="M' + x + ' ' + y + 'L' + x2 + ' ' + y2 + '"/>'
  }
  const ids = series.map((t) => t.id),
    params = new URLSearchParams(location.search)

  const notices = []
  const spanParam = Number(params.get('days'))
  let span = [7, 30, 90].includes(spanParam) ? spanParam : 90
  if (params.has('days') && spanParam !== span)
    notices.push('That period is unavailable. Showing 90 days.')
  let end = days.findIndex((d) => d.date === params.get('end'))
  if (end < 0) {
    end = days.length - 1
    if (params.has('end'))
      notices.push('No observation for the requested date. Showing ' + dateFmt(last) + '.')
  }
  const requested = (params.get('topics') || params.get('topic') || '').split(',').filter(Boolean)
  let selected = new Set(requested.filter((id) => ids.includes(id)))
  if (requested.some((id) => !ids.includes(id))) notices.push('Unavailable articles were skipped.')
  if (!selected.size) selected = new Set(ids)
  let rows,
    ordered,
    step,
    locked = null,
    preview = null
  const chart = $('#chart'),
    table = $('#ranking')
  $('#span').textContent = 'Archive   ' + periodName(start, last) + '  ·  UTC'
  $('#coverage').textContent =
    'The archive contains ' +
    days.length +
    ' recorded days from ' +
    dateFmt(start) +
    ' to ' +
    dateFmt(last) +
    '.'
  $('#article-links').replaceChildren(
    ...topics.map((t) => {
      const a = textTag('a', t.label + ' ↗')
      a.href = 'https://en.wikipedia.org/wiki/' + encodeURIComponent(t.title)
      a.target = '_blank'
      a.rel = 'noopener'
      return a
    }),
  )
  const custom = new Option('Selected articles', 'group')
  custom.disabled = true
  topicInput.replaceChildren(
    new Option('all ' + ids.length + ' articles', ''),
    ...topics.map((t) => new Option(t.label, t.id)),
    custom,
  )
  topicInput.onchange = () => {
    selected = new Set(topicInput.value ? [topicInput.value] : ids)
    reflect()
    url()
  }
  function url() {
    $('#date-notice').textContent = ''
    const url = new URL(location.href)
    const q = url.searchParams
    q.set('days', span)
    q.set('end', days[end].date)
    q.delete('topics')
    q.delete('topic')
    if (selected.size === 1) q.set('topic', [...selected][0])
    else if (selected.size < ids.length) q.set('topics', ids.filter((id) => selected.has(id)).join(','))
    try {
      history.replaceState(null, '', url)
    } catch {}
  }
  function chartView() {
    step = 352 / rows.length
    const tracks = [],
      labels = []
    const ringGap = 37
    for (const [k, t] of ordered.entries()) {
      const r = Number((326 - (k + 1) * ringGap + 2).toFixed(2)),
        width = ringGap - 4
      const strokes = t.values
        .map((v, i) => {
          const h = Number(((width * v) / (t.peak || 1)).toFixed(2))
          const a = 4 + i * step,
            gap = Math.min(0.16, step * 0.06)
          return sector(r, Number((r + h).toFixed(2)), a + gap, a + step - gap)
        })
        .join('')
      tracks.push(
        '<g class="ring" data-key="' +
          t.id +
          '" fill="' +
          t.color +
          '"><path opacity=".09" d="' +
          sector(r, r + width, 4, 356) +
          '"/><path d="' +
          strokes +
          '"/></g>',
      )
    }
    const stride = rows.length <= 7 ? 1 : rows.length <= 30 ? 5 : 15
    for (let i = 0; i < rows.length; i++) {
      const a = 4 + (i + 0.5) * step,
        bold = i % stride === 0
      labels.push(line(332, bold ? 345 : 337, a, bold ? 'bold' : 'tick'))
      if (!bold) continue
      const [x, y] = xy(359, a),
        angle = a > 90 && a < 270 ? a + 180 : a
      labels.push(
        '<text text-anchor="middle" dominant-baseline="central" transform="translate(' +
          x +
          ' ' +
          y +
          ') rotate(' +
          angle +
          ')">' +
          dateFmt(rows[i].date, false) +
          '</text>',
      )
    }
    // The break at the top separates the first date from the final date.
    labels.push('<path d="M-5 -334L0 -326L5 -334Z" fill="#282920"/>')
    $('#labels').innerHTML = labels.join('')
    $('#tracks').innerHTML = tracks.join('')
    chart.setAttribute('aria-valuemax', rows.length)
  }

  function spark(t) {
    const min = Math.min(...t.values),
      range = t.peak - min || 1
    const first = +utc(rows[0].date),
      interval = +utc(rows.at(-1).date) - first
    t.pts = t.values.map((v, i) => [
      interval ? (106 * (+utc(rows[i].date) - first)) / interval : 53,
      26 - ((v - min) * 23) / range,
    ])
    const segments = []
    t.pts.forEach((pt, i) => {
      if (!i || utc(rows[i].date) - utc(rows[i - 1].date) !== dayMs) segments.push([])
      segments.at(-1).push(pt)
    })
    const paths = segments
      .map((pts) => {
        if (pts.length === 1)
          return '<circle fill="' + t.color + '" r="2" cx="' + pts[0][0] + '" cy="' + pts[0][1] + '"/>'
        const path = 'M' + pts.map((p) => p.map((x) => +x.toFixed(2))).join('L')
        return (
          '<path fill="' +
          t.color +
          '" opacity=".095" d="' +
          path +
          'L' +
          pts.at(-1)[0] +
          ' 29H' +
          pts[0][0] +
          'Z"/><path d="' +
          path +
          '" stroke="' +
          t.color +
          '" fill="none" stroke-width="1.5" vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round"/>'
        )
      })
      .join('')
    return (
      '<svg class="spark" viewBox="-2 0 110 29" preserveAspectRatio="none" aria-hidden="true">' +
      paths +
      '<circle class="dot" fill="' +
      t.color +
      '" r="0"/></svg>'
    )
  }
  function tableView() {
    const allViews = ordered.reduce((sum, t) => sum + t.total, 0)
    table.replaceChildren(
      ...ordered.map((t) => {
        const row = document.createElement('tr')
        row.className = 'row'
        row.dataset.id = t.id
        row.style.setProperty('--hue', t.color)
        row.innerHTML =
          '<td><button type="button" class="name"><span class="swatch"><svg class="icon" aria-hidden="true"><use href="#check"/></svg></span></button></td><td class="trend">' +
          spark(t) +
          '</td><td><strong>' +
          fmt(t.total) +
          '</strong></td><td class="share">' +
          (allViews ? percent.format(t.total / allViews) : '—') +
          '</td>'
        const btn = row.querySelector('button')
        btn.append(t.label)
        row.onclick = () => {
          if (selected.has(t.id)) {
            if (selected.size === 1) selected = new Set(ids)
            else selected.delete(t.id)
          } else selected.add(t.id)
          reflect()
          url()
        }
        const spotlight = (on) =>
          all('.ring').forEach((r) =>
            r.classList.toggle('soft', on && selected.has(t.id) && r.dataset.key !== t.id),
          )
        row.onmouseenter = () => spotlight(true)
        row.onmouseleave = () => spotlight(false)
        btn.onfocus = () => {
          if (btn.matches(':focus-visible')) spotlight(true)
        }
        btn.onblur = () => spotlight(false)
        return row
      }),
    )
  }
  function reflect() {
    all('.row').forEach((row) => {
      const active = selected.has(row.dataset.id),
        b = row.querySelector('button')
      b.setAttribute('aria-pressed', active)
      row.classList.toggle('muted', !active)
      row.title =
        selected.size === 1 && active
          ? 'Show all articles'
          : (active ? 'Remove ' : 'Add ') + b.textContent
    })
    all('.ring').forEach((r) => {
      r.classList.remove('soft')
      r.classList.toggle('off', !selected.has(r.dataset.key))
    })
    $('#reset').hidden = selected.size === ids.length
    $('#compare').textContent =
      selected.size === ids.length
        ? 'Select article rows to compare a smaller group.'
        : selected.size + ' of ' + ids.length + ' articles selected.'
    const group = selected.size > 1 && selected.size < ids.length
    custom.hidden = !group
    custom.text = selected.size + ' articles'
    topicInput.value = selected.size === 1 ? [...selected][0] : group ? 'group' : ''
    $('#prefix').textContent = selected.size === 1 ? 'pageviews for' : 'pageviews across'
    $('#total').textContent = fmt(
      ordered.reduce((sum, t) => sum + (selected.has(t.id) ? t.total : 0), 0),
    )
    read(locked, true)
  }
  function read(index, force = false) {
    if (!force && index === preview) return
    preview = index
    const probe = index !== null,
      j = probe ? index : rows.length - 1,
      entry = rows[j]
    const total = [...selected].reduce((sum, id) => sum + entry.views[id], 0)
    $('#read-date').textContent = dateFmt(entry.date)
    $('#day-total').textContent = fmt(total)
    $('#resetDay').hidden = locked === null
    $('#hubTop').textContent = probe ? dateFmt(entry.date, false) : 'Period'
    $('#hubValue').textContent = probe ? fmt(total) : rows.length
    $('#hubLabel').textContent = probe ? 'views' : rows.length === 1 ? 'day' : 'days'
    $('.hub').classList.toggle('probe', probe)
    $('#instruction').textContent =
      locked !== null ? 'Select that day again to clear.' : 'Select a day to explore.'
    $('#live').textContent = dateFmt(entry.date) + ', ' + fmt(total) + ' pageviews.'
    $('#highlight').innerHTML = probe
      ? '<path d="' +
        sector(101, 330, 4 + step * index, 4 + step * (index + 1)) +
        '" fill="none" stroke="#191a16" stroke-width="2"/><circle cx="' +
        xy(338, 4 + (index + 0.5) * step)[0] +
        '" cy="' +
        xy(338, 4 + (index + 0.5) * step)[1] +
        '" r="5.5" fill="#191a16"/>'
      : ''
    chart.setAttribute('aria-valuenow', j + 1)
    chart.setAttribute('aria-valuetext', $('#live').textContent)
    all('.row').forEach((row, i) => {
      const dot = row.querySelector('.dot')
      const [x, y] = ordered[i].pts[j]
      dot.setAttribute('cx', x)
      dot.setAttribute('cy', y)
      dot.setAttribute('r', probe ? 3.5 : 0)
    })
  }
  function refresh() {
    const cutoff = +utc(days[end].date) - (span - 1) * dayMs
    let first = end
    while (first > 0 && utc(days[first - 1].date) >= cutoff) first--
    rows = days.slice(first, end + 1)
    const range = longDate.formatRange(utc(rows[0].date), utc(rows.at(-1).date))
    const label = rows.length < span ? rows.length + ' of ' + span + ' days available' : span + ' days'
    $('#chart-dates').textContent = range + ' · ' + label
    ordered = series
      .map((t) => {
        const values = rows.map((d) => d.views[t.id])
        return { ...t, values, total: values.reduce((a, b) => a + b, 0), peak: Math.max(...values) }
      })
      .sort((a, b) => b.total - a.total || a.label.localeCompare(b.label))
    all('[data-days]').forEach((btn) => btn.setAttribute('aria-pressed', +btn.dataset.days === span))
    dateInput.min = start
    dateInput.max = last
    dateInput.value = days[end].date
    $('#dateText').textContent = dateFmt(days[end].date)
    $('#previous-day').disabled = end === 0
    $('#next-day').disabled = end === days.length - 1
    locked = null
    chartView()
    tableView()
    reflect()
  }
  function position(event) {
    const b = chart.getBoundingClientRect(),
      x = (event.clientX - b.left) / b.width - 0.5,
      y = (event.clientY - b.top) / b.height - 0.5
    const radius = Math.hypot(x, y) * 770
    if (radius < 102 || radius > 380) return null
    const a = (Math.atan2(x, -y) / DEG + 360) % 360
    return Math.max(0, Math.min(rows.length - 1, Math.floor((a - 4) / step)))
  }
  chart.onpointermove = (e) => {
    if (e.pointerType === 'mouse' && locked === null) read(position(e))
  }
  chart.onpointerleave = () => read(locked)
  chart.onclick = (e) => {
    const i = position(e)
    locked = i === locked ? null : i
    read(locked, true)
  }
  chart.onkeydown = (e) => {
    if (
      ![
        'ArrowRight',
        'ArrowUp',
        'ArrowLeft',
        'ArrowDown',
        'Home',
        'End',
        'Escape',
        'Enter',
        ' ',
      ].includes(e.key)
    )
      return
    e.preventDefault()
    if (e.key === 'Escape') locked = null
    else if (e.key === 'Home') locked = 0
    else if (e.key === 'End') locked = rows.length - 1
    else if (e.key === 'Enter' || e.key === ' ') locked = locked === null ? (preview ?? 0) : null
    else {
      const dir = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : -1
      locked =
        locked === null
          ? dir > 0
            ? 0
            : rows.length - 1
          : Math.max(0, Math.min(rows.length - 1, locked + dir))
    }
    read(locked, true)
  }
  $('#resetDay').onclick = () => {
    locked = null
    read(null, true)
  }
  $('#reset').onclick = () => {
    selected = new Set(ids)
    reflect()
    url()
  }
  all('[data-days]').forEach(
    (btn) =>
      (btn.onclick = () => {
        span = +btn.dataset.days
        refresh()
        url()
      }),
  )

  dateInput.onclick = (e) => {
    try {
      if (e.isTrusted && e.target.showPicker) {
        e.target.showPicker()
        e.preventDefault()
      }
    } catch {}
  }
  const bounds = 'Choose a recorded date between ' + dateFmt(start) + ' and ' + dateFmt(last) + '.'
  dateInput.oninput = dateInput.onchange = (e) => {
    const found = days.findIndex((d) => d.date === dateInput.value)
    if (found < 0) {
      $('#date-notice').textContent = bounds
      if (e.type === 'change' && !dateInput.value) dateInput.value = days[end].date
      return
    }
    $('#date-notice').textContent = ''
    if (found !== end) {
      end = found
      refresh()
      url()
    }
  }
  dateInput.onblur = () => {
    if (dateInput.value !== days[end].date) {
      dateInput.value = days[end].date
      $('#date-notice').textContent = bounds
    }
  }
  $('#previous-day').onclick = () => {
    end--
    refresh()
    url()
  }
  $('#next-day').onclick = () => {
    end++
    refresh()
    url()
  }
  $('#download').disabled = false
  $('#download').onclick = () => {
    const list = ordered.filter((t) => selected.has(t.id))
    const csv = [
      'Date (UTC),' +
        list.map((t) => '"' + t.label.replaceAll('"', '""') + '"').join(',') +
        ',Total pageviews',
      ...rows.map((r) => {
        const data = list.map((t) => r.views[t.id])
        return [r.date, ...data, data.reduce((a, b) => a + b, 0)].join(',')
      }),
    ].join('\r\n')
    let a = document.createElement('a')
    a.download = 'attention-atlas-' + rows[0].date + '-' + rows.at(-1).date + '.csv'
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(a.href), 4000)
  }

  $('#status').hidden = true
  $('#atlas').hidden = false
  refresh()
  $('#date-notice').textContent = notices.join(' ')
}
$('#about').onclick = () => $('#notes').showModal()
$('#dismiss').onclick = () => $('#notes').close()
$('#notes').onclick = (e) => {
  const box = $('#notes').getBoundingClientRect()
  if (
    e.target === $('#notes') &&
    (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom)
  )
    $('#notes').close()
}
async function load() {
  const status = byId('status')
  status.dataset.state = 'loading'
  status.textContent = 'Loading the readership archive…'
  const relative = './data/pageviews.json'
  const official = ['adabillions.github.io', 'adabuilds.com', 'www.adabuilds.com'].includes(
    location.hostname,
  )
  if (location.protocol === 'file:' && window.bundledAtlas) {
    initialize(window.bundledAtlas)
    return
  }
  const raw = 'https://raw.githubusercontent.com/adabillions/attention-atlas/main/data/pageviews.json'
  for (const url of official ? [raw, relative] : [relative]) {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 6000)
    try {
      const response = await fetch(url, { signal: controller.signal, cache: 'no-cache' })
      if (!response.ok) throw Error('Archive request failed')
      const body = await response.text()
      initialize(JSON.parse(body))
      const download = byId('json')
      if (download.href.startsWith('blob:')) URL.revokeObjectURL(download.href)
      download.href = URL.createObjectURL(new Blob([body], { type: 'application/json' }))
      $('footer a').href = url
      return
    } catch {
      // If the live archive cannot load, try the local snapshot.
    } finally {
      clearTimeout(timeout)
    }
  }
  byId('atlas').hidden = true
  status.hidden = false
  status.dataset.state = 'error'
  status.textContent = 'The readership archive could not be loaded.'
  const retry = textTag('button', 'Try again')
  retry.type = 'button'
  retry.addEventListener('click', load)
  status.append(retry)
}
load()
