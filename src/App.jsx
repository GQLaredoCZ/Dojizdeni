import { useEffect, useMemo, useState } from "react"
import { motion } from "framer-motion"
import * as XLSX from "xlsx-js-style"
import { QRCodeSVG } from "qrcode.react"
import { CalendarDays, Car, ChevronLeft, ChevronRight, Download, Loader2, LogIn, LogOut, Plus, RefreshCw, Settings, UserPlus, Users, X, KeyRound, Copy, Check, Menu, ChevronDown, ChevronUp } from "lucide-react"

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || ""
const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || ""
const configured = Boolean(SUPABASE_URL && SUPABASE_KEY)
const monthName = new Intl.DateTimeFormat("cs-CZ", { month: "long", year: "numeric" })
const money = new Intl.NumberFormat("cs-CZ", { style: "currency", currency: "CZK", maximumFractionDigits: 0 })
const PERSON_STYLES = [
  { color: "bg-blue-500", soft: "bg-blue-50 border-blue-200 text-blue-800" },
  { color: "bg-emerald-500", soft: "bg-emerald-50 border-emerald-200 text-emerald-800" },
  { color: "bg-amber-500", soft: "bg-amber-50 border-amber-200 text-amber-800" },
  { color: "bg-violet-500", soft: "bg-violet-50 border-violet-200 text-violet-800" },
  { color: "bg-rose-500", soft: "bg-rose-50 border-rose-200 text-rose-800" },
  { color: "bg-cyan-500", soft: "bg-cyan-50 border-cyan-200 text-cyan-800" },
]

function isoDate(date) { return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")}` }
function formatDate(value) { return value ? new Intl.DateTimeFormat("cs-CZ").format(new Date(`${value}T12:00:00`)) : "" }
function directionLabel(direction) { return direction === "round" ? "Tam i zpět" : direction === "back" ? "Pouze zpět" : "Pouze tam" }
function styleFor(index) { return PERSON_STYLES[index % PERSON_STYLES.length] }

let refreshPromise = null
function decodeJwtExpiry(token) {
  try { return JSON.parse(atob(token.split(".")[1].replace(/-/g,"+").replace(/_/g,"/"))).exp * 1000 } catch { return 0 }
}
function readStoredSession() {
  try { return JSON.parse(localStorage.getItem("travel-session") || "null") } catch { return null }
}
function storeSession(session) {
  if (session) localStorage.setItem("travel-session", JSON.stringify(session))
  else localStorage.removeItem("travel-session")
  window.dispatchEvent(new CustomEvent("travel-session-changed", { detail: session }))
}
async function refreshStoredSession() {
  if (refreshPromise) return refreshPromise
  refreshPromise = (async () => {
    const current = readStoredSession()
    if (!current?.refresh_token) throw new Error("Platnost přihlášení vypršela. Přihlaste se prosím znovu.")
    const response = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
      method: "POST",
      headers: { apikey: SUPABASE_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: current.refresh_token }),
    })
    const data = await response.json().catch(() => null)
    if (!response.ok || !data?.access_token) {
      storeSession(null)
      throw new Error("Platnost přihlášení vypršela. Přihlaste se prosím znovu.")
    }
    storeSession(data)
    return data
  })().finally(() => { refreshPromise = null })
  return refreshPromise
}
async function api(path, { method="GET", token, body, retry=true }={}) {
  let activeToken = token
  if (activeToken && decodeJwtExpiry(activeToken) - Date.now() < 60_000) {
    activeToken = (await refreshStoredSession()).access_token
  }
  const response = await fetch(`${SUPABASE_URL}${path}`, {
    method,
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${activeToken || SUPABASE_KEY}`,
      "Content-Type": "application/json",
      Prefer: method === "POST" || method === "PATCH" ? "return=representation" : "return=minimal",
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await response.text()
  let data = null
  if (text) { try { data = JSON.parse(text) } catch { data = text } }
  const expired = response.status === 401 && /jwt|token|expired/i.test(`${data?.msg||""} ${data?.message||""} ${data?.error_description||""}`)
  if (expired && retry && token) {
    const renewed = await refreshStoredSession()
    return api(path, { method, token: renewed.access_token, body, retry:false })
  }
  if (!response.ok) throw new Error(data?.msg || data?.message || data?.error_description || "Požadavek se nepodařil.")
  return data
}
function getStoredSession() {
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""))
  const accessToken = hash.get("access_token")
  const refreshToken = hash.get("refresh_token")
  if (accessToken && hash.get("type") === "recovery") {
    const recoverySession = { access_token: accessToken, refresh_token: refreshToken, user: { email: "" } }
    localStorage.setItem("travel-session", JSON.stringify(recoverySession))
    return recoverySession
  }
  return readStoredSession()
}

function makeSpayd(settings, settlement, person, year, month){
  const iban=String(settings?.iban||"").replace(/\s/g,"").toUpperCase()
  if(!/^CZ[0-9]{22}$/.test(iban))return null
  const amount=Number(settlement.amount)
  if(!Number.isFinite(amount)||amount<=0)return null
  const vs=String(settlement.variable_symbol||"").trim()
  const msg=`${settings.message_prefix||"Cestovne"} ${person?.name||""} ${String(month+1).padStart(2,"0")}/${year}`.normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[*/]/g," ").slice(0,60)
  const parts=["SPD*1.0",`ACC:${iban}`,`AM:${amount.toFixed(2)}`,"CC:CZK",`MSG:${msg}`]
  if(/^\d{1,10}$/.test(vs))parts.push(`X-VS:${vs}`)
  return parts.join("*")
}

export default function App() {
  const [session, setSession] = useState(getStoredSession)
  const [recoveryMode, setRecoveryMode] = useState(() => new URLSearchParams(window.location.hash.replace(/^#/, "")).get("type") === "recovery")
  const [people, setPeople] = useState([])
  const [closures, setClosures] = useState([])
  const [settlements, setSettlements] = useState([])
  const [paymentSettings, setPaymentSettings] = useState(null)
  const [showClosurePreview, setShowClosurePreview] = useState(false)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false) // MOBILE_LAYOUT_V1
  const [mobileSettlementOpen, setMobileSettlementOpen] = useState(false)
  const [expandedPaymentId, setExpandedPaymentId] = useState(null)
  const [paymentBusy, setPaymentBusy] = useState(false)
  const [paymentError, setPaymentError] = useState("")
  const [copiedSettlementId, setCopiedSettlementId] = useState(null)
  const [copyError, setCopyError] = useState("")
  const [trips, setTrips] = useState([])
  const [role, setRole] = useState(null)
  const isAdmin = role === "admin"
  const [cursor, setCursor] = useState(new Date())
  const [selectedPeople, setSelectedPeople] = useState([])
  const [showTripForm, setShowTripForm] = useState(false)
  const [showPersonForm, setShowPersonForm] = useState(false)
  const [showPasswordForm, setShowPasswordForm] = useState(false)
  const [editingTrip, setEditingTrip] = useState(null)
  const [viewingTrip, setViewingTrip] = useState(null) // TRIP_READONLY_DETAIL_V1
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [newPerson, setNewPerson] = useState("")
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [form, setForm] = useState({ personId:"", date:isoDate(new Date()), direction:"round", purpose:"", amount:"" })

  const year = cursor.getFullYear(), month = cursor.getMonth()
  const firstDay = new Date(year, month, 1)
  const mondayOffset = (firstDay.getDay()+6)%7
  const daysInMonth = new Date(year, month+1, 0).getDate()
  const cells = Array.from({length:42}, (_,i) => { const d=i-mondayOffset+1; return d>=1 && d<=daysInMonth ? d : null })

  useEffect(() => {
    const sync = e => setSession(e.detail)
    window.addEventListener("travel-session-changed", sync)
    return () => window.removeEventListener("travel-session-changed", sync)
  }, [])
  useEffect(() => {
    if (!session?.refresh_token || recoveryMode) return
    const refresh = async () => { try { await refreshStoredSession() } catch { setSession(null) } }
    const expiry = decodeJwtExpiry(session.access_token)
    const delay = Math.max(5_000, expiry - Date.now() - 60_000)
    const timer = setTimeout(refresh, delay)
    const onVisible = () => { if (document.visibilityState === "visible" && decodeJwtExpiry(readStoredSession()?.access_token || "") - Date.now() < 60_000) refresh() }
    document.addEventListener("visibilitychange", onVisible)
    return () => { clearTimeout(timer); document.removeEventListener("visibilitychange", onVisible) }
  }, [session?.access_token, session?.refresh_token, recoveryMode])

  async function loadData() {
    if (!session?.access_token) return
    setLoading(true); setError("")
    try {
      const [profileData,peopleData,tripsData,closureData,settlementData,settingsData] = await Promise.all([
        api(`/rest/v1/profiles?select=role&user_id=eq.${session.user.id}`, {token:session.access_token}),
        api("/rest/v1/people?select=*&order=created_at.asc", {token:session.access_token}),
        api("/rest/v1/trips?select=*&order=date.asc", {token:session.access_token}),
        api("/rest/v1/monthly_closures?select=*&order=year.desc,month.desc", {token:session.access_token}),
        api("/rest/v1/settlements?select=*", {token:session.access_token}),
        api("/rest/v1/payment_settings?select=*&id=eq.1", {token:session.access_token}),
      ])
      setRole(profileData?.[0]?.role || "user")
      const styled = peopleData.map((p,i)=>({...p,...styleFor(i)}))
      setPeople(styled)
      setSelectedPeople(cur => cur.length ? cur.filter(id=>styled.some(p=>p.id===id)) : styled.map(p=>p.id))
      setTrips(tripsData.map(t=>({...t,personId:t.person_id})))
      setClosures(closureData)
      setSettlements(settlementData)
      setPaymentSettings(settingsData?.[0] || null)
      if (!form.personId && styled[0]) setForm(cur=>({...cur,personId:styled[0].id}))
    } catch(e) { setError(e.message) } finally { setLoading(false) }
  }
  useEffect(()=>{ loadData() },[session?.access_token])

  const monthTrips = useMemo(()=>trips.filter(t=>{
    const d=new Date(`${t.date}T12:00:00`)
    return d.getFullYear()===year && d.getMonth()===month && selectedPeople.includes(t.personId)
  }),[trips,year,month,selectedPeople])
  const currentClosure = closures.find(c=>c.year===year && c.month===month+1 && c.status==="closed")
  const currentSettlements = currentClosure ? settlements.filter(s=>s.closure_id===currentClosure.id) : []
  const closurePreview = people.map(p=>{
    const own=trips.filter(t=>t.personId===p.id && t.date>=`${year}-${String(month+1).padStart(2,"0")}-01` && t.date<isoDate(new Date(year,month+1,1)))
    return {person:p,count:own.length,amount:own.reduce((a,t)=>a+Number(t.amount),0)}
  }).filter(x=>x.count>0)
  const monthEnded = new Date(year,month+1,1)<=new Date(new Date().getFullYear(),new Date().getMonth(),new Date().getDate())
  async function closeCurrentMonth(){
    if(!isAdmin || currentClosure || !monthEnded)return
    setPaymentBusy(true);setPaymentError("")
    try {
      await api("/rest/v1/rpc/close_month",{method:"POST",token:session.access_token,body:{p_year:year,p_month:month+1}})
      setShowClosurePreview(false)
      await loadData()
    } catch(e){setPaymentError(e.message)} finally{setPaymentBusy(false)}
  }
  async function copyPaymentDetails(settlement, person){
    const iban = String(paymentSettings?.iban || "").replace(/\s/g, "").toUpperCase()
    if (!iban || !Number.isFinite(Number(settlement.amount))) {
      setCopyError("Platební údaje nejsou kompletní.")
      return
    }
    const vs = String(settlement.variable_symbol || "").trim()
    const message = `${paymentSettings?.message_prefix || "Cestovne"} ${person?.name || ""} ${String(month+1).padStart(2,"0")}/${year}`
    const text = [
      "Evidence cestovného",
      `Období: ${monthName.format(cursor)}`,
      `Osoba: ${person?.name || ""}`,
      `Příjemce: ${paymentSettings?.account_name || ""}`,
      `IBAN: ${iban}`,
      `Částka: ${money.format(Number(settlement.amount))}`,
      `Variabilní symbol: ${vs || "neuveden"}`,
      `Zpráva: ${message}`
    ].filter(Boolean).join("\n")
    try {
      await navigator.clipboard.writeText(text)
      setCopiedSettlementId(settlement.id)
      setCopyError("")
      window.setTimeout(() => setCopiedSettlementId(id => id === settlement.id ? null : id), 2500)
    } catch {
      setCopyError("Kopírování se nezdařilo. Otevři aplikaci přes HTTPS a povol přístup ke schránce.")
    }
  }
  async function setPaymentStatus(settlement,paid){
    if(!isAdmin)return
    setPaymentBusy(true);setPaymentError("")
    try {
      await api(`/rest/v1/rpc/${paid?"mark_settlement_paid":"mark_settlement_unpaid"}`,{method:"POST",token:session.access_token,body:{p_settlement_id:settlement.id}})
      await loadData()
    } catch(e){setPaymentError(e.message)} finally{setPaymentBusy(false)}
  }
  const total=monthTrips.reduce((s,t)=>s+Number(t.amount),0)
  const roundTrips=monthTrips.filter(t=>t.direction==="round").length

  function shiftMonth(delta){ setCursor(new Date(year,month+delta,1)) }
  function togglePerson(id){ setSelectedPeople(cur=>cur.includes(id)?cur.filter(x=>x!==id):[...cur,id]) }
  function openForDate(date){ if(!isAdmin || closures.some(c=>c.status==="closed" && c.year===Number(date.slice(0,4)) && c.month===Number(date.slice(5,7))))return; setEditingTrip(null); setForm(cur=>({...cur,personId:cur.personId||people[0]?.id||"",date,purpose:"",amount:"",direction:"round"})); setShowTripForm(true) }
  function openEditTrip(trip){ if(!isAdmin || closures.some(c=>c.status==="closed" && c.year===Number(trip.date.slice(0,4)) && c.month===Number(trip.date.slice(5,7)))){setViewingTrip(trip);return;} setEditingTrip(trip); setConfirmDelete(false); setForm({personId:trip.personId,date:trip.date,direction:trip.direction,purpose:trip.purpose||"",amount:String(trip.amount)}); setShowTripForm(true) }
  function logout(){ storeSession(null); setSession(null); setPeople([]); setTrips([]); setClosures([]); setSettlements([]); setPaymentSettings(null); setSelectedPeople([]); setRole(null) }

  async function submitTrip(e){
    e.preventDefault(); if(!isAdmin){setError("Tento účet má pouze oprávnění k náhledu.");return} if(closures.some(c=>c.status==="closed" && c.year===Number(form.date.slice(0,4)) && c.month===Number(form.date.slice(5,7)))){setError("Měsíc je uzavřený.");return} setLoading(true); setError("")
    try {
      const payload={person_id:form.personId,date:form.date,direction:form.direction,purpose:form.purpose.trim(),amount:Number(form.amount||0)}
      if(editingTrip){
        const rows=await api(`/rest/v1/trips?id=eq.${editingTrip.id}`,{method:"PATCH",token:session.access_token,body:payload})
        const saved=rows[0]
        setTrips(cur=>cur.map(t=>t.id===editingTrip.id?{...saved,personId:saved.person_id}:t))
      } else {
        const rows=await api("/rest/v1/trips",{method:"POST",token:session.access_token,body:{...payload,created_by:session.user.id}})
        const saved=rows[0]
        setTrips(cur=>[...cur,{...saved,personId:saved.person_id}])
      }
      setShowTripForm(false); setEditingTrip(null); setConfirmDelete(false); setForm(cur=>({...cur,purpose:"",amount:""}))
    } catch(e){ setError(e.message) } finally { setLoading(false) }
  }
  async function deleteTrip(){
    if(!isAdmin){setError("Tento účet má pouze oprávnění k náhledu.");return}
    if(!editingTrip)return
    setLoading(true); setError("")
    try {
      await api(`/rest/v1/trips?id=eq.${editingTrip.id}`,{method:"DELETE",token:session.access_token})
      setTrips(cur=>cur.filter(t=>t.id!==editingTrip.id))
      setShowTripForm(false); setEditingTrip(null); setConfirmDelete(false)
    } catch(e){ setError(e.message) } finally { setLoading(false) }
  }
  async function addPerson(e){
    e.preventDefault(); if(!isAdmin){setError("Tento účet má pouze oprávnění k náhledu.");return} const name=newPerson.trim(); if(!name)return
    setLoading(true); setError("")
    try {
      const rows=await api("/rest/v1/people",{method:"POST",token:session.access_token,body:{name,created_by:session.user.id}})
      const person={...rows[0],...styleFor(people.length)}
      setPeople(cur=>[...cur,person]); setSelectedPeople(cur=>[...cur,person.id]); setForm(cur=>({...cur,personId:person.id}))
      setNewPerson(""); setShowPersonForm(false)
    } catch(e){ setError(e.message) } finally { setLoading(false) }
  }

  async function changePassword(e){
    e.preventDefault(); const data=new FormData(e.currentTarget); const password=String(data.get("password")||""); const confirm=String(data.get("confirm")||"")
    if(password.length<8){setError("Nové heslo musí mít alespoň 8 znaků.");return} if(password!==confirm){setError("Zadaná hesla se neshodují.");return}
    setLoading(true); setError("")
    try { await api("/auth/v1/user",{method:"PUT",token:session.access_token,body:{password}}); setShowPasswordForm(false); alert("Heslo bylo úspěšně změněno.") }
    catch(e){setError(e.message)} finally{setLoading(false)}
  }
  function exportExcel(){
    if(!monthTrips.length){ setError("Pro vybraný měsíc nejsou žádné cesty k exportu."); return }
    try {
      const rows=[...monthTrips].sort((a,b)=>a.date.localeCompare(b.date)).map(t=>{
        const p=people.find(x=>x.id===t.personId)
        return {Datum:formatDate(t.date),Osoba:p?.name||"Neznámá osoba",Směr:directionLabel(t.direction),Poznámka:t.purpose||"","Cestovné (Kč)":Number(t.amount)}
      })
      const ws=XLSX.utils.json_to_sheet(rows)
      ws["!autofilter"]={ref:`A1:E${rows.length+1}`}; ws["!cols"]=[{wch:14},{wch:22},{wch:18},{wch:35},{wch:18}]
      for(let r=1;r<=rows.length;r++){ const a=XLSX.utils.encode_cell({r,c:4}); if(ws[a]) ws[a].z='#,##0 "Kč"' }
      const summary=people.filter(p=>selectedPeople.includes(p.id)).map(p=>{
        const pt=monthTrips.filter(t=>t.personId===p.id)
        return {Osoba:p.name,"Pouze tam":pt.filter(t=>t.direction==="there").length,"Pouze zpět":pt.filter(t=>t.direction==="back").length,"Tam i zpět":pt.filter(t=>t.direction==="round").length,"Celkem cest":pt.length,"Cestovné celkem (Kč)":pt.reduce((s,t)=>s+Number(t.amount),0)}
      }).filter(x=>x["Celkem cest"]>0)
      summary.push({Osoba:"CELKEM","Pouze tam":monthTrips.filter(t=>t.direction==="there").length,"Pouze zpět":monthTrips.filter(t=>t.direction==="back").length,"Tam i zpět":roundTrips,"Celkem cest":monthTrips.length,"Cestovné celkem (Kč)":total})
      const sws=XLSX.utils.aoa_to_sheet([["Měsíční přehled cestovného"],["Období",monthName.format(cursor)],["Počet cest",monthTrips.length],["Cestovné celkem",total],["Export vytvořen",new Date().toLocaleString("cs-CZ")],[]])
      XLSX.utils.sheet_add_json(sws,summary,{origin:"A7"}); sws["!cols"]=[{wch:24},{wch:15},{wch:15},{wch:15},{wch:15},{wch:24}]
      const wb=XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb,ws,"Cesty"); XLSX.utils.book_append_sheet(wb,sws,"Souhrn")
      XLSX.writeFile(wb,`cestovne-${year}-${String(month+1).padStart(2,"0")}.xlsx`)
    } catch(e){ setError(`Export do Excelu se nepodařil: ${e.message}`) }
  }

  if(!configured) return <SetupScreen />
  if(recoveryMode && session) return <RecoveryScreen session={session} onDone={()=>{window.history.replaceState({},document.title,window.location.pathname);setRecoveryMode(false)}} />
  if(!session) return <LoginScreen onLogin={setSession} />

  return <div className="min-h-screen bg-slate-50 text-slate-900">
    <header className="border-b border-slate-200 bg-white"><div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-5 py-4">
      <div className="flex items-center gap-3"><div className="rounded-2xl bg-blue-600 p-2.5 text-white"><Car className="h-5 w-5"/></div><div><div className="flex flex-wrap items-center gap-2"><h1 className="text-xl font-bold">Kalendář spolujízd</h1>{role && <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${isAdmin?"bg-blue-100 text-blue-700":"bg-slate-100 text-slate-600"}`}>{isAdmin?"Správce":"Pouze náhled"}</span>}</div><p className="text-sm text-slate-500">Přihlášen: {session.user?.email}</p></div></div>
      <div className="hidden flex-wrap gap-2 md:flex"><Button variant="outline" onClick={loadData}><RefreshCw className={`h-4 w-4 ${loading?"animate-spin":""}`}/>Obnovit</Button><Button variant="outline" onClick={exportExcel} disabled={!monthTrips.length}><Download className="h-4 w-4"/>Exportovat Excel</Button>{isAdmin&&<Button variant="outline" onClick={()=>setShowPersonForm(true)}><UserPlus className="h-4 w-4"/>Přidat osobu</Button>}{isAdmin&&<Button onClick={()=>openForDate(isoDate(new Date()))}><Plus className="h-4 w-4"/>Přidat cestu</Button>}<Button variant="outline" onClick={()=>setShowPasswordForm(true)}><KeyRound className="h-4 w-4"/>Změnit heslo</Button><Button variant="ghost" onClick={logout}><LogOut className="h-4 w-4"/>Odhlásit</Button></div>
    </div><div className="mx-auto max-w-7xl px-5 pb-3 md:hidden"><div className="flex items-center gap-2">{isAdmin&&<Button className="flex-1" onClick={()=>openForDate(isoDate(new Date()))}><Plus className="h-4 w-4"/>Přidat cestu</Button>}<Button variant="outline" className="flex-1" onClick={()=>setMobileMenuOpen(x=>!x)} aria-expanded={mobileMenuOpen}><Menu className="h-4 w-4"/>Menu {mobileMenuOpen?<ChevronUp className="h-4 w-4"/>:<ChevronDown className="h-4 w-4"/>}</Button></div>{mobileMenuOpen&&<div className="mt-3 grid grid-cols-2 gap-2 rounded-xl bg-slate-50 p-3"><Button variant="outline" onClick={()=>{loadData();setMobileMenuOpen(false)}}><RefreshCw className="h-4 w-4"/>Obnovit</Button><Button variant="outline" onClick={()=>{exportExcel();setMobileMenuOpen(false)}} disabled={!monthTrips.length}><Download className="h-4 w-4"/>Export Excel</Button>{isAdmin&&<Button variant="outline" onClick={()=>{setShowPersonForm(true);setMobileMenuOpen(false)}}><UserPlus className="h-4 w-4"/>Přidat osobu</Button>}<Button variant="outline" onClick={()=>{setShowPasswordForm(true);setMobileMenuOpen(false)}}><KeyRound className="h-4 w-4"/>Změnit heslo</Button><Button variant="ghost" onClick={logout}><LogOut className="h-4 w-4"/>Odhlásit</Button></div>}</div></header>
    <main className="mx-auto max-w-7xl space-y-5 px-5 py-6">
      {error&&<div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
      <section className="grid grid-cols-3 gap-2 sm:gap-4"><Metric icon={<CalendarDays className="h-5 w-5"/>} label="Cesty tento měsíc" value={monthTrips.length}/><Metric icon={<Car className="h-5 w-5"/>} label="Cesty tam i zpět" value={roundTrips}/><Metric icon={<Users className="h-5 w-5"/>} label="Cestovné celkem" value={money.format(total)}/></section>
        <Card className="p-3 sm:p-5 space-y-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between" data-settlement-header="compact"><div><h2 className="text-lg font-semibold">Měsíční vyúčtování</h2><p className="text-sm text-slate-500">{monthName.format(cursor)}</p></div><div className="flex flex-wrap items-center gap-2" data-layout="PAYMENT_BADGES_INLINE_V1"><span className={`rounded-full px-3 py-1 text-sm font-medium ${currentClosure?"bg-emerald-100 text-emerald-800":"bg-slate-100 text-slate-600"}`}>{currentClosure?"Uzavřeno":"Neuzavřeno"}</span>{!isAdmin && currentClosure && currentSettlements.length>0 && (()=>{
  const allPaid = currentSettlements.every(s=>s.status==="paid")
  return <span data-payment-badge="PAYMENT_BADGE_V1" className={allPaid ? "rounded-full bg-emerald-100 px-3 py-1 text-sm font-medium text-emerald-800" : "rounded-full bg-red-100 px-3 py-1 text-sm font-medium text-red-700"}>{allPaid?"Zaplaceno":"Nezaplaceno"}</span>
})()}</div></div>
          {isAdmin && !currentClosure && <Button disabled={!monthEnded || paymentBusy || !closurePreview.length} onClick={()=>{setPaymentError("");setShowClosurePreview(true)}}>Zpracovat platby</Button>}
          {isAdmin && !monthEnded && !currentClosure && <p className="text-sm text-slate-500">Měsíc lze uzavřít až po jeho skončení.</p>}
          {currentClosure && <Button variant="outline" className="w-full md:hidden" onClick={()=>setMobileSettlementOpen(x=>!x)}>{mobileSettlementOpen?"Skrýt vyúčtování":"Zobrazit vyúčtování"}{mobileSettlementOpen?<ChevronUp className="h-4 w-4"/>:<ChevronDown className="h-4 w-4"/>}</Button>}
            {currentClosure && (currentSettlements.length ? <div className={`${mobileSettlementOpen?"grid":"hidden"} gap-4 md:grid sm:grid-cols-2 lg:grid-cols-3`}>{currentSettlements.map(st=>{
            const person=people.find(p=>p.id===st.person_id)
            const qr=makeSpayd(paymentSettings,st,person,year,month)
            return <div key={st.id} className="min-w-0 space-y-2 rounded-xl border p-4"><div className="font-semibold">{person?.name||"Osoba"}</div><div className="text-sm">{st.trip_count} jízd · <strong>{money.format(Number(st.amount))}</strong></div><div className={`text-sm font-medium ${st.status==="paid"?"text-emerald-700":"text-amber-700"}`}>{st.status==="paid"?`Zaplaceno${st.paid_at?` (${new Date(st.paid_at).toLocaleDateString("cs-CZ")})`:""}`:"Nezaplaceno"}</div>{st.status!=="paid" && Number(st.amount)>0 && (qr?<div className="space-y-2"><Button variant="outline" className="w-full md:hidden" onClick={()=>setExpandedPaymentId(id=>id===st.id?null:st.id)}>{expandedPaymentId===st.id?"Skrýt QR platbu":"Zobrazit QR platbu"}</Button><div className={`${expandedPaymentId===st.id?"block":"hidden"} md:block`}><div className="w-fit rounded-lg bg-white p-2"><QRCodeSVG value={qr} size={176} level="M"/></div></div><p className="break-all text-xs text-slate-500">IBAN: {paymentSettings.iban}</p><p className="text-xs text-slate-500">VS: {st.variable_symbol||"neuveden"}</p><Button variant="outline" onClick={()=>copyPaymentDetails(st,person)}>{copiedSettlementId===st.id?<Check className="h-4 w-4"/>:<Copy className="h-4 w-4"/>}{copiedSettlementId===st.id?"Zkopírováno":"Kopírovat platební údaje"}</Button></div>:<p className="text-xs text-amber-700">QR platba není dostupná: zkontroluj IBAN v payment_settings.</p>)}{isAdmin && <Button variant="outline" disabled={paymentBusy} onClick={()=>setPaymentStatus(st,st.status!=="paid")}>{st.status==="paid"?"Vrátit na nezaplaceno":"Označit zaplaceno"}</Button>}</div>
          })}</div>:<p className="text-sm text-slate-500">Za tento měsíc nevzniklo žádné vyúčtování.</p>)}
          {paymentError&&<p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{paymentError}</p>}{copyError&&<p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{copyError}</p>}
        </Card>
      <Card><div className="flex flex-col gap-4 border-b p-5 md:flex-row md:items-center md:justify-between"><div className="flex items-center gap-2"><Button variant="outline" onClick={()=>shiftMonth(-1)}><ChevronLeft className="h-4 w-4"/></Button><h2 className="min-w-52 text-center text-lg font-semibold capitalize">{monthName.format(cursor)}</h2><Button variant="outline" onClick={()=>shiftMonth(1)}><ChevronRight className="h-4 w-4"/></Button></div><div className="flex flex-wrap gap-2">{people.map(p=>isAdmin?<button key={p.id} onClick={()=>togglePerson(p.id)} className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm font-medium ${selectedPeople.includes(p.id)?p.soft:"border-slate-200 bg-white text-slate-400"}`}><span className={`h-2.5 w-2.5 rounded-full ${p.color}`}/>{p.name}</button>:<span key={p.id} className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm font-medium ${p.soft}`}><span className={`h-2.5 w-2.5 rounded-full ${p.color}`}/>{p.name}</span>)}</div></div>
      <div className="w-full overflow-hidden"><div className="w-full"><div className="grid grid-cols-7 border-b bg-slate-50 text-center text-[10px] font-semibold uppercase text-slate-500 sm:text-xs">{["Po","Út","St","Čt","Pá","So","Ne"].map(d=><div key={d} className="px-0.5 py-2 sm:p-3">{d}</div>)}</div><div className="grid grid-cols-7">{cells.map((day,index)=>{const date=day?`${year}-${String(month+1).padStart(2,"0")}-${String(day).padStart(2,"0")}`:"";const dt=monthTrips.filter(t=>t.date===date);const today=date===isoDate(new Date());return <div key={index} onClick={()=>day&&openForDate(date)} className={`group min-w-0 min-h-[72px] border-b border-r p-1 sm:min-h-24 sm:p-1.5 md:min-h-32 md:p-2 ${day?(isAdmin?"cursor-pointer bg-white hover:bg-blue-50/50":"bg-white"):"bg-slate-50"}`}>{day&&<div className="mb-1 flex items-center justify-between sm:mb-2"><div className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] sm:h-7 sm:w-7 sm:text-sm ${today?"bg-blue-600 font-bold text-white":"text-slate-600"}`}>{day}</div>{isAdmin&&<Plus className="hidden h-4 w-4 text-blue-500 opacity-0 group-hover:opacity-100 sm:block"/>}</div>}<div className="space-y-1 sm:space-y-1.5">{dt.map(t=>{const p=people.find(x=>x.id===t.personId);return <motion.div key={t.id} onClick={e=>{e.stopPropagation();openEditTrip(t)}} className={`min-w-0 overflow-hidden rounded border px-0.5 py-1 text-[9px] leading-tight sm:rounded-lg sm:px-2 sm:py-2 sm:text-xs md:text-sm ${"cursor-pointer "}${p?.soft||"bg-slate-50"}`} title={`${p?.name||""} · ${directionLabel(t.direction)}`}><div className="hidden truncate font-semibold sm:block">{p?.name}</div><div className="truncate text-center font-bold sm:text-left">{money.format(Number(t.amount))}</div></motion.div>})}</div></div>})}</div></div></div></Card>
    </main>
      {isAdmin&&showClosurePreview&&<Modal title={`Uzavřít ${monthName.format(cursor)}`} close={()=>setShowClosurePreview(false)}><div className="max-h-[65vh] space-y-4 overflow-y-auto"><p className="text-sm text-slate-600">Po potvrzení se uloží vyúčtování a jízdy za měsíc už nepůjde měnit.</p><div className="space-y-2">{closurePreview.map(x=><div key={x.person.id} className="flex justify-between gap-3 border-b py-2 text-sm"><span>{x.person.name} ({x.count} jízd)</span><strong>{money.format(x.amount)}</strong></div>)}</div><div className="flex justify-between font-bold"><span>Celkem</span><span>{money.format(closurePreview.reduce((s,x)=>s+x.amount,0))}</span></div>{paymentError&&<p className="text-sm text-red-600">{paymentError}</p>}<div className="flex justify-end gap-2"><Button variant="outline" onClick={()=>setShowClosurePreview(false)}>Zrušit</Button><Button disabled={paymentBusy} onClick={closeCurrentMonth}>Potvrdit uzávěrku</Button></div></div></Modal>}
      {viewingTrip&&<Modal title="Detail jízdy" close={()=>setViewingTrip(null)}><div className="space-y-4"><dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-3 text-sm"><dt className="text-slate-500">Datum</dt><dd className="font-medium">{formatDate(viewingTrip.date)}</dd><dt className="text-slate-500">Osoba</dt><dd className="font-medium">{people.find(p=>p.id===viewingTrip.personId)?.name||""}</dd><dt className="text-slate-500">Směr</dt><dd className="font-medium">{directionLabel(viewingTrip.direction)}</dd><dt className="text-slate-500">Částka</dt><dd className="font-semibold">{money.format(Number(viewingTrip.amount))}</dd><dt className="text-slate-500">Poznámka</dt><dd className="whitespace-pre-wrap break-words">{viewingTrip.purpose||"Bez poznámky"}</dd></dl><p className="rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-600">Pouze náhled. Údaje nelze měnit.</p><div className="flex justify-end"><Button onClick={()=>setViewingTrip(null)}>Zavřít</Button></div></div></Modal>}
      {showPasswordForm&&<Modal close={()=>setShowPasswordForm(false)} title="Změnit heslo"><form onSubmit={changePassword} className="space-y-5"><Field label="Nové heslo"><Input name="password" type="password" minLength="8" required/></Field><Field label="Potvrdit nové heslo"><Input name="confirm" type="password" minLength="8" required/></Field>{error&&<p className="text-sm text-red-600">{error}</p>}<div className="flex justify-end gap-3"><Button variant="outline" onClick={()=>setShowPasswordForm(false)}>Zrušit</Button><Button type="submit" disabled={loading}>Změnit heslo</Button></div></form></Modal>}
      {isAdmin&&showPersonForm&&<Modal close={()=>setShowPersonForm(false)} title="Nový dojíždějící"><form onSubmit={addPerson} className="space-y-5"><Field label="Jméno"><Input autoFocus required value={newPerson} onChange={e=>setNewPerson(e.target.value)} placeholder="Např. Petr"/></Field><div className="flex justify-end gap-3"><Button variant="outline" onClick={()=>setShowPersonForm(false)}>Zrušit</Button><Button type="submit" disabled={loading}>Přidat</Button></div></form></Modal>}
      {isAdmin&&showTripForm&&<Modal close={()=>{setShowTripForm(false);setEditingTrip(null);setConfirmDelete(false)}} title={editingTrip?"Upravit cestu":"Nová cesta"}><form onSubmit={submitTrip} className="space-y-5"><div className="grid gap-5 sm:grid-cols-2"><Field label="Koho vezeš"><Select required value={form.personId} onChange={e=>setForm({...form,personId:e.target.value})}><option value="" disabled>Vyber osobu</option>{people.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field><Field label="Datum"><Input type="date" required value={form.date} onChange={e=>setForm({...form,date:e.target.value})}/></Field><Field label="Směr cesty"><Select value={form.direction} onChange={e=>setForm({...form,direction:e.target.value})}><option value="round">Tam i zpět</option><option value="there">Pouze tam</option><option value="back">Pouze zpět</option></Select></Field><Field label="Cestovné (Kč)"><Input type="number" min="0" required value={form.amount} onChange={e=>setForm({...form,amount:e.target.value})}/></Field></div><Field label="Poznámka"><Input value={form.purpose} onChange={e=>setForm({...form,purpose:e.target.value})}/></Field>{editingTrip&&confirmDelete&&<div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700"><p className="font-semibold">Opravdu chcete tuto cestu smazat?</p><p className="mt-1">{formatDate(editingTrip.date)} · {directionLabel(editingTrip.direction)} · {money.format(Number(editingTrip.amount))}</p><div className="mt-3 flex gap-2"><Button variant="outline" onClick={()=>setConfirmDelete(false)}>Zrušit</Button><Button variant="danger" onClick={deleteTrip} disabled={loading}>Potvrdit smazání</Button></div></div>}<div className="flex flex-wrap justify-between gap-3"><div>{editingTrip&&!confirmDelete&&<Button variant="danger" onClick={()=>setConfirmDelete(true)}>Smazat</Button>}</div><div className="flex gap-3"><Button variant="outline" onClick={()=>{setShowTripForm(false);setEditingTrip(null);setConfirmDelete(false)}}>Zrušit</Button><Button type="submit" disabled={loading}>{editingTrip?"Uložit změny":"Uložit cestu"}</Button></div></div></form></Modal>}
  </div>
}

function LoginScreen({onLogin}){
  const [email,setEmail]=useState(""); const [password,setPassword]=useState(""); const [loading,setLoading]=useState(false); const [error,setError]=useState(""); const [message,setMessage]=useState(""); const [forgot,setForgot]=useState(false)
  async function login(e){e.preventDefault();setLoading(true);setError("");try{const data=await api("/auth/v1/token?grant_type=password",{method:"POST",body:{email,password}});storeSession(data);onLogin(data)}catch(err){setError(err.message)}finally{setLoading(false)}}
  async function reset(e){e.preventDefault();setLoading(true);setError("");try{await api(`/auth/v1/recover?redirect_to=${encodeURIComponent(window.location.origin)}`,{method:"POST",body:{email}});setMessage("Pokud účet existuje, poslali jsme odkaz pro obnovení hesla.")}catch(err){setError(err.message)}finally{setLoading(false)}}
  return <div className="flex min-h-screen items-center justify-center bg-slate-100 p-4"><Card className="w-full max-w-md p-6"><h1 className="text-2xl font-bold">{forgot?"Zapomenuté heslo":"Evidence cestovného"}</h1><form onSubmit={forgot?reset:login} className="mt-5 space-y-4"><Field label="E-mail"><Input type="email" required value={email} onChange={e=>setEmail(e.target.value)}/></Field>{!forgot&&<Field label="Heslo"><Input type="password" required value={password} onChange={e=>setPassword(e.target.value)}/></Field>}{error&&<p className="text-sm text-red-600">{error}</p>}{message&&<p className="text-sm text-emerald-700">{message}</p>}<Button type="submit" disabled={loading} className="w-full">{loading?<Loader2 className="h-4 w-4 animate-spin"/>:forgot?<KeyRound className="h-4 w-4"/>:<LogIn className="h-4 w-4"/>}{forgot?"Odeslat odkaz":"Přihlásit"}</Button><Button variant="ghost" className="w-full" onClick={()=>{setForgot(!forgot);setError("");setMessage("")}}>{forgot?"Zpět na přihlášení":"Zapomenuté heslo?"}</Button></form></Card></div>
}
function RecoveryScreen({session,onDone}){
  const [loading,setLoading]=useState(false); const [error,setError]=useState("")
  async function save(e){e.preventDefault();const d=new FormData(e.currentTarget),password=String(d.get("password")||""),confirm=String(d.get("confirm")||"");if(password.length<8){setError("Nové heslo musí mít alespoň 8 znaků.");return}if(password!==confirm){setError("Zadaná hesla se neshodují.");return}setLoading(true);try{await api("/auth/v1/user",{method:"PUT",token:session.access_token,body:{password}});alert("Heslo bylo úspěšně nastaveno.");onDone()}catch(err){setError(err.message)}finally{setLoading(false)}}
  return <div className="flex min-h-screen items-center justify-center bg-slate-100 p-4"><Card className="w-full max-w-md p-6"><h1 className="text-2xl font-bold">Nastavit nové heslo</h1><form onSubmit={save} className="mt-5 space-y-4"><Field label="Nové heslo"><Input name="password" type="password" minLength="8" required/></Field><Field label="Potvrdit heslo"><Input name="confirm" type="password" minLength="8" required/></Field>{error&&<p className="text-sm text-red-600">{error}</p>}<Button type="submit" disabled={loading} className="w-full">Nastavit heslo</Button></form></Card></div>
}
function SetupScreen(){return <div className="flex min-h-screen items-center justify-center bg-slate-100 p-4"><Card className="w-full max-w-2xl p-6"><div className="mb-4 w-fit rounded-2xl bg-amber-100 p-3 text-amber-700"><Settings className="h-6 w-6"/></div><h1 className="text-2xl font-bold">Dokonči připojení k Supabase</h1><p className="mt-2 text-sm text-slate-500">V kořeni projektu vytvoř soubor .env.local a vlož do něj:</p><pre className="mt-5 overflow-x-auto rounded-xl bg-slate-950 p-4 text-sm text-slate-100">VITE_SUPABASE_URL=https://tvuj-projekt.supabase.co{"\n"}VITE_SUPABASE_ANON_KEY=sb_publishable_xxxxxxxxx</pre></Card></div>}
function Button({children,className="",variant="default",type="button",...props}){const v={default:"border-blue-600 bg-blue-600 text-white hover:bg-blue-700",outline:"border-slate-300 bg-white text-slate-700 hover:bg-slate-50",ghost:"border-transparent bg-transparent text-slate-600 hover:bg-slate-100",danger:"border-red-600 bg-red-600 text-white hover:bg-red-700"};return <button type={type} className={`inline-flex h-10 items-center justify-center gap-2 rounded-lg border px-4 text-sm font-medium transition disabled:opacity-50 ${v[variant]} ${className}`} {...props}>{children}</button>}
function Card({children,className=""}){return <div className={`rounded-2xl border border-slate-200 bg-white shadow-sm ${className}`}>{children}</div>}
function Input({className="",...props}){return <input className={`h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100 ${className}`} {...props}/>}
function Select({children,...props}){return <select className="h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm outline-none focus:border-blue-500" {...props}>{children}</select>}
function Field({label,children}){return <label className="block space-y-1.5"><span className="text-sm font-medium text-slate-700">{label}</span>{children}</label>}
function Metric({icon,label,value}){return <Card className="min-w-0 p-2.5 sm:p-5"><div className="flex min-w-0 flex-col items-center gap-1 text-center sm:flex-row sm:gap-4 sm:text-left"><div className="hidden rounded-xl bg-blue-50 p-3 text-blue-600 sm:block">{icon}</div><div className="min-w-0"><p className="text-[10px] leading-tight text-slate-500 sm:text-sm">{label}</p><p className="whitespace-nowrap text-[clamp(11px,3.4vw,18px)] font-bold sm:text-2xl">{value}</p></div></div></Card>}
function Modal({close,title,children}){return <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-sm"><motion.div initial={{opacity:0,scale:.97}} animate={{opacity:1,scale:1}} className="w-full max-w-xl rounded-2xl bg-white p-6 shadow-2xl"><div className="mb-5 flex items-center justify-between"><h2 className="text-xl font-bold">{title}</h2><Button variant="ghost" onClick={close}><X className="h-5 w-5"/></Button></div>{children}</motion.div></div>}
