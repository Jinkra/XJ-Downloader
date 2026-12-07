# 小金下载器与 musicdl 的桥接脚本：从标准输入读一个 JSON 请求，向标准输出写一个 JSON 结果。
# musicdl（https://github.com/CharlesPikachu/musicdl，PolyForm Noncommercial 1.0.0）只在内部使用。
# musicdl 自己会往控制台打印进度，这些输出全部改写到 stderr，stdout 只留最后的 JSON。
import contextlib
import json
import sys


def song_dict(s):
    url = s.download_url if isinstance(s.download_url, str) else ''
    protocol = str(getattr(s, 'protocol', '') or 'HTTP').upper()
    valid = bool(getattr(s, 'with_valid_download_url', False)) and url.startswith('http') and protocol == 'HTTP'
    headers = getattr(s, 'default_download_headers', None) or {}
    cookies = getattr(s, 'default_download_cookies', None) or {}
    return {
        'source': s.source or '',
        'id': str(s.identifier or ''),
        'title': s.song_name or '',
        'artist': (s.singers or '').replace(', ', ' / ').replace(',', ' / '),
        'album': s.album or '',
        'duration': int(s.duration_s or 0),
        'cover': s.cover_url or '',
        'lyric': s.lyric if isinstance(s.lyric, str) else '',
        'ext': (s.ext or '').lower(),
        'size': int(s.file_size_bytes or 0),
        'url': url if valid else '',
        'headers': {str(k): str(v) for k, v in dict(headers).items()},
        'cookie': '; '.join(f'{k}={v}' for k, v in dict(cookies).items()),
    }


def main():
    request = json.loads(sys.stdin.buffer.read().decode('utf-8'))
    out = sys.stdout
    with contextlib.redirect_stdout(sys.stderr):
        import musicdl
        if request.get('action') == 'version':
            result = {'version': getattr(musicdl, '__version__', '')}
        else:
            from concurrent.futures import ThreadPoolExecutor, wait
            from musicdl.musicdl import MusicClient

            def one(name):
                cfg = {name: {'work_dir': request['work_dir'], 'search_size_per_source': int(request.get('size', 5))}}
                return MusicClient(music_sources=[name], init_music_clients_cfg=cfg).search(keyword=request['keyword']) or {}

            # musicdl 默认逐个音源搜索；这里每个音源一个线程并行，超时的音源直接放弃
            pool = ThreadPoolExecutor(max_workers=len(request['sources']))
            futures = [pool.submit(one, name) for name in request['sources']]
            done, _ = wait(futures, timeout=float(request.get('timeout', 25)))
            pool.shutdown(wait=False, cancel_futures=True)
            groups = []
            for future in done:
                try:
                    groups.extend((future.result() or {}).values())
                except Exception:
                    pass
            items = []
            for infos in groups:
                for song in infos or []:
                    try:
                        item = song_dict(song)
                    except Exception:
                        continue
                    if item['id'] and item['title']:
                        items.append(item)
            result = {'items': items}
    out.buffer.write(json.dumps(result, ensure_ascii=False).encode('utf-8'))
    out.flush()
    # 超时音源的线程可能还在跑，直接结束进程
    import os
    os._exit(0)


if __name__ == '__main__':
    main()
