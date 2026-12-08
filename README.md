# エイトファミリア社内ポータル（Cloudflare版）セットアップ手順

このフォルダには、Cloudflare Workers上で動く社内ポータルの一式が入っています。
Claude Artifact版と違い、共有（Share）権限に関係なく、パスワードを知っている人なら誰でも
物件情報の登録・PDFアップロードができます。

以下のコマンドは、すべてこのフォルダ（`ポータルサイト`）の中で、**ご自身のパソコンのターミナル**
（コマンドプロンプト／PowerShell／ターミナルアプリ）で実行してください。

## 0. 事前準備

- Node.js がインストールされていること（`node -v` で確認）
- ご自身のCloudflareアカウント（すでにお持ちとのことです）

## 1. 依存パッケージのインストール

```
npm install
```

## 2. Cloudflareへのログイン

```
npx wrangler login
```

ブラウザが開くので、Cloudflareアカウントでログイン・許可してください。
（このコマンドで、あなたのパソコンとCloudflareが直接やり取りします。パスワードやトークンを
Claudeに教える必要は一切ありません。）

## 3. データベース（D1）の作成

```
npx wrangler d1 create eight-familia-db
```

実行すると、以下のような出力が表示されます。

```
[[d1_databases]]
binding = "DB"
database_name = "eight-familia-db"
database_id = "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
```

この `database_id` の値をコピーして、`wrangler.toml` を開き、
`REPLACE_WITH_YOUR_DATABASE_ID` の部分を書き換えて保存してください。

## 4. ファイル保存用ストレージ（R2）の作成

```
npx wrangler r2 bucket create eight-familia-myosoku
```

## 5. データベースにテーブルと初期ユーザーを作成

```
npm run db:init:remote
```

（山田・佐藤・鈴木・高橋・田中の5名の初期ユーザーが作成されます。既存のClaude Artifact版と同じ内容です。）

## 6. パスワード・秘密鍵の設定

サイト全体を保護する共通パスワードを設定します（社内で共有する合言葉です）。

```
npx wrangler secret put SITE_PASSWORD
```

入力を求められるので、社内で使う合言葉を入力してください。

続けて、内部的にログイン状態を保つための秘密鍵（誰にも教える必要はありません。ランダムな
長い文字列であれば何でも構いません）を設定します。

```
npx wrangler secret put SESSION_SECRET
```

適当な長いランダム文字列（32文字以上推奨）を入力してください。

## 7. デプロイ

```
npm run deploy
```

成功すると、`https://eight-familia-portal.<あなたのアカウント名>.workers.dev` のようなURLが
表示されます。これが新しいポータルのURLです。

## 8. 動作確認

1. 表示されたURLをブラウザで開く
2. ログイン画面でパスワード（手順6で設定したもの）を入力
3. ポータルが表示されたら、物件情報の登録・PDFアップロードを試してみてください

## 運用メモ

- 社内の方には「URL」と「パスワード」の2つを共有してください。個別の招待は不要です。
- パスワードを変更したい場合は、再度 `npx wrangler secret put SITE_PASSWORD` を実行してください。
- コードを修正したときは、`npm run deploy` を再実行すれば反映されます。
- 「ユーザー管理」画面での氏名・所属追加など、より高度な変更が必要になったらお知らせください。
