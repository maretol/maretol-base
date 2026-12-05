import type { SubmitResult } from '@/pages/box/submit'

// 匿名投稿ボックスのフォーム（components/box/BoxForm.astro）の動作。
// island にせず、フォームの script から呼ぶ。Turnstile のウィジェットが自分で DOM を書き換えるので、React の管理下に置かない

// 送信してから次に送れるようになるまでの時間（ミリ秒）。押し間違いの連投を防ぐためのもので、
// サーバー側の制限（pages/box/submit.ts）とは別に、ブラウザの中だけで数える。長さは送信者には示さない
export const COOLDOWN_MS = 60 * 1000

// 最後に送信した時刻（ミリ秒）を置く localStorage のキー
const LAST_SENT_KEY = 'box:lastSentAt'

// 前の送信から COOLDOWN_MS 経っていなければ true。
// lastSentAt が未来の時刻のとき（端末の時計を戻したとき）は、待たせ続けないよう false にする
export function isCoolingDown(lastSentAt: number | null, now: number): boolean {
  if (lastSentAt === null || !Number.isFinite(lastSentAt)) {
    return false
  }
  const elapsed = now - lastSentAt
  return elapsed >= 0 && elapsed < COOLDOWN_MS
}

// Turnstile のスクリプト（api.js）が置くグローバル。読み込み前は無い
declare global {
  interface Window {
    turnstile?: { reset: () => void }
  }
}

// localStorage を使えない環境（保存を禁じる設定など）では、送信の間隔を見ずに動かす
function readLastSentAt(): number | null {
  try {
    const value = localStorage.getItem(LAST_SENT_KEY)
    return value === null ? null : Number(value)
  } catch {
    return null
  }
}

function writeLastSentAt(now: number): void {
  try {
    localStorage.setItem(LAST_SENT_KEY, String(now))
  } catch {
    // 保存できなくても送信は済んでいる
  }
}

async function submit(form: HTMLFormElement): Promise<SubmitResult> {
  try {
    const response = await fetch(form.action, {
      method: 'POST',
      body: new FormData(form),
      headers: { Accept: 'application/json' },
    })
    if (response.headers.get('Content-Type')?.includes('application/json')) {
      return (await response.json()) as SubmitResult
    }
    // JSON でない 403 は、Worker に届く前に止められたもの（WAF による日本国外からの送信の拒否など）。
    // 止められた理由はここからは分からないので、文面では理由を示さない（受け付ける条件はページに書いてある）
    if (response.status === 403) {
      return { ok: false, error: '送信を受け付けられませんでした' }
    }
    return { ok: false, error: '送信に失敗しました。時間をおいてもう一度お試しください' }
  } catch {
    return { ok: false, error: '通信に失敗しました。時間をおいてもう一度お試しください' }
  }
}

export function setupBoxForm(): void {
  const form = document.querySelector<HTMLFormElement>('form[data-box-form]')
  const textarea = form?.querySelector('textarea')
  const counter = form?.querySelector<HTMLElement>('[data-box-count]')
  const button = form?.querySelector<HTMLButtonElement>('button[type="submit"]')
  const status = form?.querySelector<HTMLElement>('[data-box-status]')
  if (!form || !textarea || !counter || !button || !status) {
    return
  }
  const sendingLabel = '送信中...'
  const sentLabel = '送信しました'
  const buttonLabel = button.textContent

  const showCount = () => {
    counter.textContent = String(textarea.value.length)
  }

  // ボタンの下に出すエラー。送信できたことは、ボタンの文言で示す
  const showError = (text: string) => {
    status.textContent = text
  }

  textarea.addEventListener('input', showCount)

  form.addEventListener('submit', (e) => {
    e.preventDefault()
    if (button.disabled) {
      return
    }
    // 送信のあとはボタンを無効にしているので、ここで止まるのは、ページを読み込み直してすぐに送ろうとしたとき
    if (isCoolingDown(readLastSentAt(), Date.now())) {
      showError('続けての送信はできません。時間をおいてからもう一度お試しください')
      return
    }
    button.disabled = true
    button.textContent = sendingLabel
    void submit(form).then((result) => {
      if (result.ok) {
        textarea.value = ''
        showCount()
        writeLastSentAt(Date.now())
        // 送信できたら、ページを読み込み直すまでボタンは押せないままにし、ボタンに「送信しました」と出す（押し間違いの連投を防ぐ）。
        // 読み込み直してすぐの送信は、上の isCoolingDown で止める。待ち時間は表示しない
        button.textContent = sentLabel
        showError('')
        return
      }
      button.textContent = buttonLabel
      showError(result.error)
      // Turnstile のトークンは 1 回しか使えないので、送り直せるように取り直す
      window.turnstile?.reset()
      button.disabled = false
    })
  })

  // ボタンは HTML では disabled にしてある（script が動かない環境で、JSON の応答をそのまま表示させない）
  showCount()
  button.disabled = false
}
