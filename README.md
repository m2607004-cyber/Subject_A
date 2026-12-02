# 科目A 過去問ドリル

基本情報技術者試験の **科目A免除試験（修了試験）** の過去問を、ブラウザで解ける問題集です。
問題と解答は、IPAが公開しているPDFを使っています。

- ランダム演習（問題数・分野・範囲を指定、未回答の問題だけ、も選べる）
- 試験回を選んで本番形式（まとめて採点・合格ライン判定・経過時間）
- 間違えた問題の復習、分野別の正答率
- 学習履歴はブラウザに保存。書き出し・読み込みで別の端末に移せる
- キーボード操作：`1`〜`4` で解答、`←` `→` で移動

## 家で使う（GitHub Pages）

1. このリポジトリを GitHub に push する
2. GitHub のリポジトリ画面 → **Settings → Pages**
3. **Source: Deploy from a branch**、**Branch: `main` / `/docs`** を選んで Save
4. 数分後に `https://<ユーザー名>.github.io/Subject_A/` で開けるようになる

## 手元のPCで動かす

`fetch` を使うので、ファイルを直接ダブルクリックではなく簡易サーバーで開きます。

```sh
python -m http.server 8000 --directory docs
# → http://localhost:8000/
```

## 問題データを作り直す

```sh
pip install pymupdf numpy pillow
python tools/download.py   # IPAからPDFを tools/cache/ に取得
python tools/extract.py    # docs/img/ と docs/data/exams.json を生成
```

- 問題PDFはスキャン画像なので、「問N」の位置を見つけて問題ごとに画像として切り出しています。
  位置の特定には Windows 標準の日本語OCR（`tools/ocr.ps1`）を使うため、再生成は Windows で行ってください。
  OCRで読めなかった番号は、前後の位置と「問」の字形の類似度で補っています。
- 解答PDFに文字情報がない回は `tools/manual_answers.json` に手で書き写したものを使います。
- 分野（テクノロジ／マネジメント／ストラテジ）が書かれていない回は、問番号から推定しています（画面に「推定」と表示）。

## 出典

独立行政法人情報処理推進機構（IPA）
[科目A試験免除制度 基本情報技術者試験（FE）](https://www.ipa.go.jp/shiken/about/menjo-fe.html)
に掲載の修了試験 問題・解答。問題は問題ごとに切り出して掲載しています（内容の改変はしていません）。
