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
- **閱讀設定**：字級、行高、黑體／明體、白／米／黑三種背景
- 鍵盤 ← → 翻頁、深色模式、手機版排版
- 沒有封面的書會依書名自動產生封面
- 閱讀函式庫（epub.js、JSZip、pdf.js）已放在 `vendor/`，不依賴外部 CDN

## 專案結構

```
index.html              書庫首頁
reader.html             閱讀器
books.json              書目資料
books/                  電子書檔案
covers/                 封面圖片
css/style.css
js/common.js            共用：書目載入、本機儲存、封面
js/app.js               首頁邏輯
js/reader.js            閱讀器邏輯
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
