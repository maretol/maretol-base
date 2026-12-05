import type { SubmitResult } from '@/pages/box/submit'

// 匿名投稿ボックスのフォーム（components/box/BoxForm.astro）の動作。
// island にせず、フォームの script から呼ぶ。Turnstile のウィジェットが自分で DOM を書き換えるので、React の管理下に置かない

// Turnstile のスクリプト（api.js）が置くグローバル。読み込み前は無い
declare global {
  interface Window {
    turnstile?: { reset: () => void }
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
  const buttonLabel = button.textContent

  const showCount = () => {
    counter.textContent = String(textarea.value.length)
  }

  const showStatus = (state: 'success' | 'error', text: string) => {
    status.dataset.state = state
    status.textContent = text
  }

  textarea.addEventListener('input', showCount)

  form.addEventListener('submit', (e) => {
    e.preventDefault()
    if (button.disabled) {
      return
    }
    button.disabled = true
    button.textContent = sendingLabel
    void submit(form).then((result) => {
      button.textContent = buttonLabel
      if (result.ok) {
        textarea.value = ''
        showCount()
        showStatus('success', '送信しました。ありがとうございます')
        // 送信できたら、ページを読み込み直すまでボタンは押せないままにする（押し間違いの連投を防ぐ。
        // 続けて送るまでの時間をサーバー側で制限しているわけではないので、待ち時間は表示しない）
        return
      }
      showStatus('error', result.error)
      // Turnstile のトークンは 1 回しか使えないので、送り直せるように取り直す
      window.turnstile?.reset()
      button.disabled = false
    })
  })

  // ボタンは HTML では disabled にしてある（script が動かない環境で、JSON の応答をそのまま表示させない）
  showCount()
  button.disabled = false
}
