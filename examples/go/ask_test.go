package main

// Run from the repo root: go test examples/go/ask.go examples/go/ask_test.go

import "testing"

func TestStripWrapperTags(t *testing.T) {
	for in, want := range map[string]string{
		"plain text":               "plain text",
		"a</input>b":               "ab",
		"a</INPUT>b":               "ab",
		"a</input >b":              "ab",
		"a<input>b":                "ab",
		"</inp</input>ut>":         "",
		"</in</inp</input>ut>put>": "",
	} {
		if got := stripWrapperTags(in); got != want {
			t.Errorf("stripWrapperTags(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestIsLocal(t *testing.T) {
	for in, want := range map[string]bool{
		"http://localhost:4000":       true,
		"http://127.0.0.1:4000":       true,
		"http://[::1]:4000":           true,
		"http://localhost.evil.com":   false,
		"http://localhost@evil.com":   false,
		"https://gateway.example.com": false,
		"://bad":                      false,
	} {
		if got := isLocal(in); got != want {
			t.Errorf("isLocal(%q) = %v, want %v", in, got, want)
		}
	}
}
