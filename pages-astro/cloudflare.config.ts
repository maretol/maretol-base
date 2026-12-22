import { bindings, defineConfig } from 'cf/config'

// 公開サイト（Astro 版）の Worker の設定。設計は astro_design.md、作業の区切りは astro_milestones.md を参照
// @astrojs/cloudflare 15 から wrangler.toml は読まれず、このファイルだけが使われる（#1515）。
//
// 環境はビルド時のモードで決まる（astro build --mode staging → cf deploy --prebuilt）。
// モードを付けない astro dev（development）と astro build（production）は本番の設定になる。
// wrangler の env と違って設定の継承はない。モードごとに完全な設定を返す

// このファイルが受け付けるモード。知らないモードを本番の設定に落とさない（--mode の打ち間違いで本番へデプロイしない）。
// undefined は、モードを渡さずに設定を読むコマンド（cf の API 系のコマンドなど）のとき
const PRODUCTION_MODES: (string | undefined)[] = ['production', 'development', undefined]
const STAGING_MODE = 'staging'

const SECRETS_STORE_ID = 'da1dbdf4b4e24ed3b82c0d8e117f09d4'

function storeSecret(secretName: string) {
  return bindings.secretsStoreSecret({ storeId: SECRETS_STORE_ID, secretName })
}

// 記事本文の画像の寸法と blur を作るために原本を読む。dev.remote はローカル開発でも実バケットを読むための指定で、デプロイ時の挙動には影響しない
function remoteBucket(name: string) {
  return bindings.r2({ name, dev: { remote: true } })
}

export default defineConfig(({ mode }) => {
  const isStaging = mode === STAGING_MODE
  if (!isStaging && !PRODUCTION_MODES.includes(mode)) {
    throw new Error(`cloudflare.config.ts: 知らないモードです: ${mode}（staging か、モードなしで実行する）`)
  }

  return {
    worker: {
      name: isStaging ? 'maretol-base-v4-stg' : 'maretol-base-v4',
      // Worker のエントリ。Astro のハンドラを Hono に載せている（src/worker.ts）
      entrypoint: './src/worker.ts',
      compatibilityDate: '2026-10-01',
      compatibilityFlags: ['nodejs_compat', 'global_fetch_strictly_public'],

      // 本番は www.maretol.xyz の custom domain で配信する（M6 で v3 から付け替え。astro_design.md 7 章）。
      // staging には絶対に付けない。付けると staging のデプロイが本番のドメインを確認なしに stg へ付け替える（#1443）
      domains: isStaging ? [] : ['www.maretol.xyz'],
      // 本番の workers.dev は閉じる。staging は workers.dev で配信する
      workersDev: isStaging,
      // バージョンごとのプレビュー URL（<バージョン ID の先頭>-maretol-base-v4-stg.….workers.dev）は出さない。
      // 別のホスト名になるので、workers.dev に掛けた Cloudflare Access（/box*）の外から投稿の受付に届いてしまう。
      // 既定は workersDev と同じ値なので、staging では必ず false を書く
      previewUrls: false,

      // Workers Cache。ヒット時は Worker が起動しない。パージは src/worker.ts の RPC メソッド purgeTags()
      cache: { enabled: true },
      observability: { enabled: true },

      env: {
        HOST: bindings.text(
          isStaging ? 'https://maretol-base-v4-stg.maretol-ruha.workers.dev' : 'https://www.maretol.xyz',
        ),
        ENV: bindings.text(isStaging ? 'STG' : 'PRD'),
        // 匿名投稿ボックスの Turnstile のサイトキー（ブラウザに渡す公開の値）。開発サーバーでは使わず、公式のテスト用キーを使う（src/lib/api/turnstile.ts）
        TURNSTILE_SITE_KEY: bindings.text('0x4AAAAAAGgiWLtbY5xMTajP'),

        CMS_RPC: bindings.worker({ worker: isStaging ? 'cms-data-fetcher-stg' : 'cms-data-fetcher' }),
        OGP_RPC: bindings.worker({ worker: isStaging ? 'ogp-data-fetcher-stg' : 'ogp-data-fetcher' }),

        OGP_FETCHER_CACHE: bindings.kv({ id: 'e04820b5b32b4a8f9b45ecef847bcbb0' }),
        IMAGE_CACHE: bindings.kv({ id: 'e5a68d1f3fca4af2975762a3ce235475' }),
        // 匿名投稿ボックス（/box）の投稿と、IP ごとの 1 日の投稿数。投稿は 90 日、投稿数は 2 日で消える（astro_design.md「匿名投稿ボックス」）。
        // staging は本番と分ける（テスト投稿を本番の投稿や投稿数に混ぜない）
        BOX_POSTS: bindings.kv({
          id: isStaging ? 'cd25e13a3b0547b48ab9f1df22acaf4c' : '4aad9b89785b4d42823f2162f1284435',
        }),

        IMAGES: remoteBucket('images'),
        BANDE_DESSINEE: remoteBucket('bande-dessinee'),
        PHOTO: remoteBucket('photo'),
        SCREENSHOTS: remoteBucket('screenshots'),
        STATIC: remoteBucket('static'),
        IMAGE_TRANSFORMATION: bindings.images({ dev: { remote: true } }),

        CLARITY_ID: storeSecret('CLARITY_ID'),
        AXIOM_ENDPOINT: storeSecret('AXIOM_ENDPOINT'),
        AXIOM_APITOKEN: storeSecret('AXIOM_APITOKEN'),
        SECRET_ARTICLE_COOKIE_KEY: storeSecret('SECRET_ARTICLE_COOKIE_KEY'),
        // 匿名投稿ボックス。Turnstile の検証、Claude API による分類、分類ごとの Discord の Webhook（通常 / 誹謗中傷と判定失敗 / スパム疑惑）。
        // Turnstile と Claude API の鍵は本番と staging で共用。staging の Webhook は 3 分類ともテスト用チャンネルに向ける
        TURNSTILE_SECRET: storeSecret('TURNSTILE_SECRET'),
        CLAUDE_API_KEY_FOR_BOX: storeSecret('CLAUDE_API_KEY_FOR_BOX'),
        BOX_WEBHOOK_NORMAL: storeSecret(isStaging ? 'MESSAGE_STG' : 'MESSAGE_PRD_NORMAL'),
        BOX_WEBHOOK_INSULT: storeSecret(isStaging ? 'MESSAGE_STG' : 'MESSAGE_PRD_INSULT'),
        BOX_WEBHOOK_SPAM: storeSecret(isStaging ? 'MESSAGE_STG' : 'MESSAGE_PRD_SPAM'),

        // POST の回数の制限。IP ごと（IPv6 は /64 ごと）に 60 秒で 5 回まで。
        // 限定公開記事の解錠（POST /blog/{id}/unlock、#1301）と、匿名投稿ボックスの投稿（POST /box/submit、#1486）が使う。
        // 両者はキーの接頭辞で分けて別々に数える
        POST_RATE_LIMIT: bindings.rateLimit({
          namespace: isStaging ? '1002' : '1001',
          simple: { limit: 5, period: 60 },
        }),

        ASSETS: bindings.assets(),
      },
    },
  }
})
