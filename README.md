# 📚 線上電子書書庫

一個純靜態的線上電子書書庫：不需要資料庫、不需要後端，放上 GitHub Pages 就能用瀏覽器瀏覽與閱讀。

## 功能

- **書庫首頁**：封面牆、搜尋（書名／作者／標籤／簡介）、分類與格式篩選、排序
- **閱讀中／我的收藏**：自動記住閱讀進度，可收藏喜歡的書
- **線上閱讀器**
  - EPUB：分頁閱讀、目錄、觸控滑動翻頁
  - PDF：逐頁顯示、縮放、PDF 書籤目錄
  - Markdown：依 `#`／`##` 標題分章
  - TXT：自動偵測「第一章」「第三回」「第二篇」「Chapter 1」等章節
- **閱讀設定**：字級、行高、京華老宋體（預設）／明體／黑體、白／米／黑三種背景
- 鍵盤 ← → 翻頁、深色模式、手機版排版
- 沒有封面的書會依書名自動產生封面
- 閱讀函式庫（epub.js、JSZip、pdf.js）已放在 `vendor/`，不依賴外部 CDN

## 字型：京華老宋體

閱讀器預設使用「京華老宋體」（作者：特里王），也可在閱讀設定的「字體」改回明體或黑體。此字型還原六、七十年代鉛字印刷的老宋體風貌，並開啟字型內建的標點置中樣式（`ss05`），符合台灣排版習慣。

- 字型檔約 35 MB（傳輸時壓縮後約 25 MB），只在第一次開書時下載，下載完成前會先用系統的明體顯示，之後由瀏覽器／App 快取，離線也能用
- 依作者授權：可免費商用、可用於網頁；**不可修改字形或散布修改版**，所以本專案直接使用原始字型檔，沒有切割或轉檔
- 授權與出處說明見 `fonts/README.md`

## 安裝成 App（PWA）

這個網站可以安裝到手機或電腦，像一般 App 一樣從主畫面開啟（全螢幕、沒有網址列）：

- **Android（Chrome）**：打開網站，點頁首的「安裝 App」按鈕；或點右上角「⋮」→「安裝應用程式」
- **iPhone／iPad（Safari）**：點分享按鈕 →「加入主畫面」
- **電腦（Chrome／Edge）**：點網址列右側的安裝圖示

安裝後，書庫頁面和讀過的書會存在裝置上，沒有網路時也能打開（星雲大師全集仍需連網）。
長按 App 圖示可直接跳到「星雲大師全集」。

> 維護提醒：修改網站的 HTML、CSS、JS 後，請把 `sw.js` 開頭的 `VERSION` 加一（例如 `v1` → `v2`），
> 已安裝的使用者才會拿到新版（下次開啟時背景更新，再下一次開啟生效）。

## 星雲大師全集閱讀模式

頁首的「星雲大師全集」（`hsingyun.html`）可以瀏覽與閱讀 [星雲大師全集](https://books.masterhsingyun.org/)：

- 依 14 大類瀏覽書目，或搜尋書名
- 用本站閱讀器閱讀（字級、行高、字體、背景主題都適用），章節可用「上一頁／下一頁」或鍵盤 ← → 切換
- **閱讀紀錄**：自動記住每本書讀到哪一章、捲到哪裡，下次從「繼續閱讀」點進去就回到原處
- 目錄中讀到章末的章節會標上 ✓，書單上顯示每本書的閱讀百分比

內文是即時從全集官網的公開 API（`cpintro.fgs.org.tw`）讀取，本站不儲存任何內文；只會把每本書的目錄快取在瀏覽器 30 天，減少對官網的請求。
全集內容著作權屬佛光山所有，此功能僅供個人閱讀；若要公開提供給他人使用，請先取得佛光山同意。
官網的 API 沒有公開文件，日後若改版，這個功能可能需要跟著調整。

## 專案結構

```
index.html              書庫首頁
hsingyun.html           星雲大師全集瀏覽頁
reader.html             閱讀器
manifest.webmanifest    App 名稱、圖示等設定（PWA）
sw.js                   Service Worker：離線快取
icons/                  App 圖示
fonts/                  京華老宋體字型檔與授權說明
css/fonts.css           字型定義
books.json              書目資料
books/                  電子書檔案
covers/                 封面圖片
css/style.css
js/common.js            共用：書目載入、本機儲存、封面
js/app.js               首頁邏輯
js/reader.js            閱讀器邏輯
js/hy-api.js            星雲大師全集 API、目錄、內文過濾
js/hsingyun.js          全集瀏覽頁邏輯
vendor/                 epub.js、JSZip、pdf.js
tools/build_catalog.py  掃描 books/ 產生書目
```

## 加入新書

1. 把 `.epub`、`.pdf`、`.md`、`.txt` 檔案放進 `books/`（可以有子資料夾）
2. 執行：

   ```bash
   python3 tools/build_catalog.py
   ```

   EPUB 會自動讀出書名、作者、簡介、語言，並把封面擷取到 `covers/`。
3. 視需要編輯 `books.json`，補上分類、標籤、簡介等欄位（重新執行腳本時，手動填的內容會保留）
4. `git commit` 並推送

> 透過 GitHub 網頁直接上傳到 `books/` 也可以：部署時會自動執行同一支腳本，把新檔案加入書目。
> 但要填寫分類、標籤時，仍建議在本機執行腳本後編輯 `books.json`。

### `books.json` 欄位

| 欄位 | 說明 |
|---|---|
| `id` | 唯一代號（用於網址與閱讀進度），建立後請勿更改 |
| `title` / `author` | 書名／作者 |
| `file` | 檔案路徑，例如 `books/xxx.epub` |
| `format` | `epub`、`pdf`、`md`、`txt`（省略時依副檔名判斷） |
| `cover` | 封面圖片路徑（選填，沒有則自動產生） |
| `category` | 分類，會出現在首頁的分類選單 |
| `tags` | 標籤陣列，可搜尋，也可在詳情頁點擊 |
| `description` | 簡介 |
| `year` / `language` | 出版年／語言（選填） |
| `added` | 加入日期，用於「最新加入」排序 |

## 本機預覽

瀏覽器不允許以 `file://` 直接讀取書檔，請用本機伺服器：

```bash
python3 -m http.server 8000
# 開啟 http://localhost:8000
```

## 部署到 GitHub Pages

1. 把程式碼合併到 `main` 分支
2. 到 repo 的 **Settings → Pages**，把 **Source** 設為 **GitHub Actions**
3. 之後每次推送到 `main`，`.github/workflows/pages.yml` 會自動部署
   網址會是 `https://<你的帳號>.github.io/ebook-library/`

## 注意事項

- **版權**：GitHub Pages 的網站是公開的，請只放公版書、開放授權書籍或你自己的作品。
- **檔案大小**：GitHub 單檔上限 100 MB，建議 repo 總容量維持在 1 GB 以下。
- 閱讀進度、收藏與設定存在瀏覽器的 localStorage，不會跨裝置同步。
- 範例書籍（古文、唐詩、論語節錄）皆為公版內容。

## 授權

`vendor/` 內的第三方函式庫依各自授權（見 `vendor/LICENSE-*`）：epub.js（BSD-2-Clause）、JSZip（MIT／GPLv3 雙授權）、pdf.js（Apache-2.0）。
