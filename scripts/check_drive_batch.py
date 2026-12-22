"""Run with Playwright and Chrome against a local api.index server and its demo account."""
import gzip
import json
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

catalog = Path(__file__).resolve().parents[1] / 'app/drive_grids/start.json.gz'
samples = json.loads(gzip.decompress(catalog.read_bytes()))['files']


def check(browser, mobile):
    context = browser.new_context(
        viewport={'width': 390, 'height': 844} if mobile else {'width': 1360, 'height': 900},
        is_mobile=mobile, has_touch=mobile)
    page = context.new_page()
    requests, errors = [], []
    page.on('pageerror', errors.append)
    page.on('request', lambda req: requests.append(urlsplit(req.url).path))
    page.goto('http://127.0.0.1:' + str(int(os.environ.get('PORT', '18781'))))
    page.fill('[name=name]', 'demo')
    page.fill('[name=password]', os.environ['DEMO_PASSWORD'])
    page.click('form [type=submit]')
    page.click('#begin')
    assert not page.locator('#show-history').count()
    checks = page.locator('#drive-batch input')
    accept = page.get_by_role('button', name='確認選擇')

    def choose():
        page.click('#upload-drive-examples')
        page.click('#upload-drive-options [aria-haspopup=dialog]')
        accept.wait_for()
        assert accept.is_disabled()
        assert checks.count() == len(samples) + 1

    def ready(items):
        page.wait_for_selector('#start-analysis:enabled', timeout=45000)
        assert page.locator('.submission[data-state=ready] b').all_inner_texts() == [
            item['filename'] for item in items]
        count = sum(len(item['pages']) for item in items)
        assert f'{len(items)} 篇共 {count} 頁' in page.locator('#send-note').inner_text()
        assert page.locator('.empty-page').count() == sum(len(item['blank']) for item in items)
        assert page.locator('body').evaluate('b => b.scrollWidth <= innerWidth')

    choose()
    checks.first.check()
    checks.first.uncheck()
    assert accept.is_disabled()
    checks.nth(1).check()
    page.keyboard.press('Escape')
    page.wait_for_selector('#drive-batch', state='detached')
    assert not page.locator('.submission').count()
    page.click('#upload-drive-examples')
    page.click('#upload-drive-options button:nth-child(2)')
    ready(samples[:1])
    page.click('#remove-file')

    # The first book is cached. Interrupt the second, then retry a different subset.
    choose()
    checks.nth(1).check()
    checks.nth(2).check()
    context.set_offline(True)
    accept.click()
    page.locator('#upload-error').filter(has_text=samples[1]['filename']).wait_for()
    assert not page.locator('.submission').count()
    context.set_offline(False)
    choose()
    checks.nth(5).check()
    checks.nth(2).check()
    assert checks.first.evaluate('input => input.indeterminate')
    accept.click()
    ready([samples[1], samples[4]])
    page.click('#remove-file')
    choose()
    # The catalogue derives headings from the first continuous span of title cells.
    titles = page.locator('#drive-batch .batch-list span').all_text_contents()
    checks.first.check()
    accept.click()
    ready(samples)
    shelf = page.locator('#file-list.example-shelf')
    assert shelf.locator('.sample-cover span').all_text_contents() == titles
    assert not shelf.locator('.read-batch-essay:visible').count()
    assert shelf.locator('.sample-pages').count() == len(samples)
    assert not shelf.locator('article').evaluate_all('(cards) => cards.some(c => c.scrollWidth > c.clientWidth)')
    card = shelf.locator('article').first
    for target in ['.sample-cover', '.sample-pages button:nth-child(2)', '.sample-pages button:last-child']:
        card.locator(target).click()
        page.wait_for_selector('#inspect-page img:visible')
        page.click('#inspect-page [data-close]')
        page.wait_for_selector('#inspect-page', state='hidden')
    assert not [path for path in requests if path.startswith(('/api/luna/', '/api/history'))]
    assert not errors, errors
    context.close()


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome')
        for mobile in (False, True):
            check(browser, mobile)
            print('mobile' if mobile else 'desktop', 'passed')
        browser.close()
