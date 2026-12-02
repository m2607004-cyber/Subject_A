"""IPAの「科目A試験免除制度」ページから修了試験の問題・解答PDFを tools/cache/ に保存する。"""
import os
import re
import urllib.request

PAGE = "https://www.ipa.go.jp/shiken/about/menjo-fe.html"
CACHE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "cache")
UA = {"User-Agent": "Mozilla/5.0 (past-exam-downloader)"}


def get(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60).read()


def main():
    os.makedirs(CACHE, exist_ok=True)
    html = get(PAGE).decode("utf-8", "replace")
    links = sorted(set(re.findall(r'href="([^"]*tokurei_(?:ans|Mondai)_\d+_FE\.pdf)"', html)))
    print(f"{len(links)} files")
    for link in links:
        path = os.path.join(CACHE, os.path.basename(link))
        if os.path.exists(path):
            continue
        url = link if link.startswith("http") else "https://www.ipa.go.jp" + link
        with open(path, "wb") as fp:
            fp.write(get(url))
        print("saved", os.path.basename(path))


if __name__ == "__main__":
    main()
