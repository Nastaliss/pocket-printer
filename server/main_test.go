package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
)

const policy = "default-src 'none'; connect-src 'none'"

func testSite() fstest.MapFS {
	return fstest.MapFS{
		// Vite escapes the quotes in attribute values.
		"index.html":       {Data: []byte(`<head><meta http-equiv="Content-Security-Policy" content="` + strings.ReplaceAll(policy, "'", "&#39;") + `"></head>`)},
		"assets/app-1.js":  {Data: []byte("console.log(1)")},
		"icon.svg":         {Data: []byte("<svg/>")},
		"assets/sub/x.css": {Data: []byte("a{}")},
	}
}

func get(t *testing.T, h http.Handler, method, target string) *httptest.ResponseRecorder {
	t.Helper()
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(method, target, nil))
	return rec
}

func TestServesThePageWithTheBuildPolicy(t *testing.T) {
	h, err := newHandler(testSite())
	if err != nil {
		t.Fatal(err)
	}
	rec := get(t, h, http.MethodGet, "/")
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "Content-Security-Policy") {
		t.Fatalf("GET / = %d %q", rec.Code, rec.Body.String())
	}
	if got, want := rec.Header().Get("Content-Security-Policy"), policy+"; frame-ancestors 'none'"; got != want {
		t.Errorf("CSP = %q, want %q", got, want)
	}
	if rec.Header().Get("Cache-Control") != "no-cache" {
		t.Errorf("index Cache-Control = %q", rec.Header().Get("Cache-Control"))
	}
	if rec.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Error("nosniff header missing")
	}
}

func TestCachesHashedAssets(t *testing.T) {
	h, _ := newHandler(testSite())
	rec := get(t, h, http.MethodGet, "/assets/app-1.js")
	if rec.Code != http.StatusOK || !strings.Contains(rec.Header().Get("Cache-Control"), "immutable") {
		t.Fatalf("asset = %d, Cache-Control %q", rec.Code, rec.Header().Get("Cache-Control"))
	}
	if ct := rec.Header().Get("Content-Type"); !strings.HasPrefix(ct, "text/javascript") {
		t.Errorf("Content-Type = %q", ct)
	}
}

func TestRefusesDirectoriesMissingFilesAndOtherMethods(t *testing.T) {
	h, _ := newHandler(testSite())
	cases := []struct {
		method, target string
		code           int
	}{
		{http.MethodGet, "/assets/", http.StatusNotFound},
		{http.MethodGet, "/assets", http.StatusNotFound},
		{http.MethodGet, "/missing.js", http.StatusNotFound},
		{http.MethodGet, "/../../etc/passwd", http.StatusNotFound},
		{http.MethodPost, "/", http.StatusMethodNotAllowed},
		{http.MethodHead, "/icon.svg", http.StatusOK},
	}
	for _, c := range cases {
		rec := get(t, h, c.method, c.target)
		if rec.Code != c.code {
			t.Errorf("%s %s = %d, want %d", c.method, c.target, rec.Code, c.code)
		}
		if rec.Header().Get("Content-Security-Policy") == "" {
			t.Errorf("%s %s has no CSP header", c.method, c.target)
		}
	}
}

func TestRefusesABuildWithoutPolicy(t *testing.T) {
	site := testSite()
	site["index.html"] = &fstest.MapFile{Data: []byte("<head></head>")}
	if _, err := newHandler(site); err == nil {
		t.Fatal("newHandler accepted an index.html without a policy")
	}
}
