// SPDX-License-Identifier: AGPL-3.0-only
package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"strings"

	"github.com/guohuiyuan/go-music-dl/core"
	"github.com/guohuiyuan/music-lib/migu"
	"github.com/guohuiyuan/music-lib/model"
)

type request struct {
	Action   string     `json:"action"`
	Platform string     `json:"platform"`
	Cookie   string     `json:"cookie"`
	Value    string     `json:"value"`
	Quality  string     `json:"quality"`
	Song     model.Song `json:"song"`
	File     string     `json:"file"`
	FileKey  string     `json:"fileKey"`
}

type resolved struct {
	URL     string            `json:"url"`
	Ext     string            `json:"ext"`
	Bitrate int               `json:"bitrate"`
	FileKey string            `json:"fileKey,omitempty"`
	Headers map[string]string `json:"headers"`
}

type songs struct {
	Title string       `json:"title"`
	Items []model.Song `json:"items"`
}

type platformTransport struct {
	domain string
	base   http.RoundTripper
}

func (t platformTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	host := req.URL.Hostname()
	if req.Header.Get("Cookie") != "" && (req.URL.Scheme != "https" || (host != t.domain && !strings.HasSuffix(host, "."+t.domain))) {
		req = req.Clone(req.Context())
		req.Header.Del("Cookie")
	}
	return t.base.RoundTrip(req)
}

func main() {
	var req request
	err := json.NewDecoder(os.Stdin).Decode(&req)
	if err == nil {
		var value any
		value, err = run(req)
		if err == nil {
			err = json.NewEncoder(os.Stdout).Encode(value)
		}
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "音乐引擎未能完成请求")
		os.Exit(1)
	}
}

func run(req request) (any, error) {
	domains := map[string]string{"netease": "163.com", "qq": "qq.com", "kugou": "kugou.com", "kuwo": "kuwo.cn", "migu": "migu.cn"}
	domain, supported := domains[req.Platform]
	if !supported {
		return nil, errors.New("unsupported source")
	}
	http.DefaultTransport = platformTransport{domain: domain, base: http.DefaultTransport}
	core.CM.SetAll(map[string]string{req.Platform: req.Cookie})
	req.Song.Source = req.Platform
	switch req.Action {
	case "search":
		items, err := core.GetSearchFunc(req.Platform)(req.Value)
		return songs{Items: items}, err
	case "link":
		song, err := core.GetParseFunc(req.Platform)(req.Value)
		if err != nil || song == nil {
			return nil, errors.New("no matching song")
		}
		return songs{Items: []model.Song{*song}}, nil
	case "playlist", "album":
		parse := core.GetParsePlaylistFunc(req.Platform)
		if req.Action == "album" {
			parse = core.GetParseAlbumFunc(req.Platform)
		}
		if parse == nil {
			return nil, errors.New("unsupported list")
		}
		list, items, err := parse(req.Value)
		if err != nil || list == nil {
			return nil, errors.New("no matching list")
		}
		return songs{Title: list.Name, Items: items}, nil
	case "resolve":
		return resolve(req)
	case "lyrics":
		return core.GetLyricFunc(req.Platform)(&req.Song)
	case "decode-migu":
		if req.Platform != "migu" || req.FileKey == "" {
			return nil, errors.New("missing audio key")
		}
		data, err := os.ReadFile(req.File)
		if err != nil {
			return nil, err
		}
		audio, err := migu.DecryptAudio(data, req.FileKey)
		if err != nil {
			return nil, err
		}
		return nil, os.WriteFile(req.File, audio, 0600)
	default:
		return nil, errors.New("unsupported action")
	}
}

func resolve(req request) (resolved, error) {
	var result resolved
	if req.Platform == "migu" {
		info, err := core.ResolveMiguDownloadInfo(&req.Song, req.Quality)
		if err != nil {
			return result, err
		}
		result.URL, result.Ext = info.URL, info.Ext
		if info.Encrypted {
			if info.FileKey == "" {
				return result, errors.New("missing audio key")
			}
			result.FileKey = info.FileKey
		}
	} else {
		var err error
		result.URL, err = core.GetDownloadFuncWithQuality(req.Platform, req.Quality)(&req.Song)
		if err != nil {
			return result, err
		}
		result.Ext, result.Bitrate = req.Song.Ext, req.Song.Bitrate
	}
	media, err := core.BuildSourceRequest(http.MethodGet, result.URL, req.Platform, "")
	if err != nil || (media.URL.Scheme != "https" && media.URL.Scheme != "http") || media.URL.Hostname() == "" {
		return result, errors.New("invalid media URL")
	}
	result.Headers = map[string]string{"User-Agent": media.UserAgent()}
	if referer := media.Referer(); referer != "" {
		result.Headers["Referer"] = referer
	}
	return result, nil
}
