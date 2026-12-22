"""Keep shared reading and scan controls. Keep personal settings local."""
from pathlib import Path

STATIC = Path(__file__).resolve().parents[1] / 'static'


def workbench(page, *, reducto=False):
    page = '\n'.join(line for line in page.splitlines()
                     if 'href="/admin"' not in line and (reducto or 'value="reducto"' not in line))
    scan = (STATIC / 'local-dialogs.html').read_text().split('<dialog id="luna-confirm"',1)[1]
    return (page.replace('<body ', '<body data-instance="cloud" ')
            .replace('</head>', '''<link rel="stylesheet" href="/static/local.css">
<link rel="stylesheet" href="/static/luna.css">
<script defer src="/static/edge.js"></script>
<script defer src="/static/cloud.js"></script>
<script defer src="/static/classroom.js"></script>
<script defer src="/static/luna-progress.js"></script>
<script defer src="/static/luna.js?v=8"></script></head>''')
            .replace('</body>', '<dialog id="luna-confirm"' + scan.replace('本機校正','雲端校正') + '</body>')
            .replace('選一篇或多篇作文，確認稿紙後再開始批改。','優先在裝置定位格線，無法定位時上傳至雲端。按「開始批改」才使用平台額度。')
            .replace('15 MB','4 MB').replace('50 MB','4 MB')
            .replace('>開始辨識</button>', '>開始批改</button><button type="button" id="local-only" hidden disabled></button>')
            .replace('<p id="send-note"', '<p id="cloud-usage" role="status"></p><p id="send-note"'))
