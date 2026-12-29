"""Serve only synthetic ApplyMate acceptance pages on loopback."""
from argparse import ArgumentParser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

FIXTURES = Path(__file__).resolve().parents[4] / 'chrome-extension' / 'tests'
PAGES = ('dropdowns.html', 'component-probes.html', 'smart-scan.html', 'action-signals.html', 'field-catalog.html', 'section-map.html', 'generic-fields.html', 'section-tree.html', 'tencent-campus.html', 'first-scan.html', 'discovery.html', 'competitions.html', 'campus.html', 'dynamic.html', 'form.html')


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        path = urlsplit(self.path).path
        if path == '/':
            path = '/discovery.html'
        if path not in {'/' + name for name in PAGES}:
            self.send_error(404)
            return
        content = (FIXTURES / path[1:]).read_bytes()
        self.send_response(200)
        self.send_header('Content-Type', 'text/html; charset=utf-8')
        self.send_header('Content-Length', str(len(content)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(content)


if __name__ == '__main__':
    parser = ArgumentParser()
    parser.add_argument('--port', type=int, default=8765)
    with ThreadingHTTPServer(('127.0.0.1', parser.parse_args().port), Handler) as server:
        print(f'测试页：http://127.0.0.1:{server.server_port}/discovery.html', flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
