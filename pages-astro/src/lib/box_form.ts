import type { SubmitResult } from '@/pages/box/submit'

// 匿名投稿ボックスのフォーム（components/box/BoxForm.astro）の動作。
// island にせず、フォームの script から呼ぶ。Turnstile のウィジェットが自分で DOM を書き換えるので、React の管理下に置かない

// 送信してから次に送れるようになるまでの時間（ミリ秒）。押し間違いの連投を防ぐためのもので、
// サーバー側の制限（pages/box/submit.ts）とは別に、ブラウザの中だけで数える
export const COOLDOWN_MS = 60 * 1000

// 最後に送信した時刻（ミリ秒）を置く localStorage のキー
const LAST_SENT_KEY = 'box:lastSentAt'

// 次に送れるようになるまでの秒数。送れるときは 0。
// lastSentAt が未来の時刻のとき（端末の時計を戻したとき）は、待ち時間が COOLDOWN_MS を超えないようにする
export function cooldownRemaining(lastSentAt: number | null, now: number): number {
  if (lastSentAt === null || !Number.isFinite(lastSentAt)) {
    return 0
  }
  const elapsed = Math.max(now - lastSentAt, 0)
  return Math.ceil(Math.max(COOLDOWN_MS - elapsed, 0) / 1000)
}

// Turnstile のスクリプト（api.js）が置くグローバル。読み込み前は無い
declare global {
  interface Window {
    turnstile?: { reset: () => void }
  }
}

// localStorage を使えない環境（保存を禁じる設定など）では、クールダウン無しで動かす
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
  const buttonLabel = button.textContent
  let sending = false

  const showCount = () => {
    counter.textContent = String(textarea.value.length)
  }

  const showStatus = (state: 'success' | 'error', text: string) => {
    status.dataset.state = state
    status.textContent = text
  }

  // ボタンの表示を、送信中・クールダウン中・送信できる、のいずれかにする。クールダウン中は 1 秒ごとに呼び直す
  const updateButton = () => {
    const remaining = cooldownRemaining(readLastSentAt(), Date.now())
    button.disabled = sending || remaining > 0
    button.textContent = sending ? '送信中...' : remaining > 0 ? `あと ${remaining} 秒で送信できます` : buttonLabel
    if (remaining > 0) {
      setTimeout(updateButton, 1000)
    }
  }

  textarea.addEventListener('input', showCount)

  form.addEventListener('submit', (e) => {
    e.preventDefault()
    if (button.disabled) {
      return
    }
    sending = true
    updateButton()
    void submit(form).then((result) => {
      sending = false
      if (result.ok) {
        textarea.value = ''
        showCount()
        writeLastSentAt(Date.now())
        showStatus('success', '送信しました。ありがとうございます')
      } else {
        showStatus('error', result.error)
      }
      // Turnstile のトークンは 1 回しか使えないので、成否にかかわらず取り直す
      window.turnstile?.reset()
      updateButton()
    })
  })

  // ボタンは HTML では disabled にしてある（script が動かない環境で、JSON の応答をそのまま表示させない）
  showCount()
  updateButton()
}
