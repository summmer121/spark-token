package common

import (
	"crypto/rand"
	"encoding/base64"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// secretFileDir returns the directory a generated secret lives in: the
// directory holding the SQLite database when it is a file path, otherwise the
// working directory. A secret stored beside the data survives restarts the same
// way the data does.
func secretFileDir() string {
	path := SQLitePath
	if index := strings.IndexByte(path, '?'); index >= 0 {
		path = path[:index]
	}
	// A memory database has no directory to share with the file.
	if path == "" || strings.Contains(path, ":memory:") {
		return "."
	}
	if dir := filepath.Dir(path); dir != "" {
		return dir
	}
	return "."
}

// loadOrCreateSecretFile returns the secret stored in name under the data
// directory, creating a random one on first start. An unreadable or empty file
// is replaced rather than left to silently break signing.
func loadOrCreateSecretFile(name string) string {
	path := filepath.Join(secretFileDir(), name)
	if content, err := os.ReadFile(path); err == nil {
		if secret := strings.TrimSpace(string(content)); secret != "" {
			return secret
		}
	}
	secret, err := newRandomSecret()
	if err != nil {
		// An unusable source of randomness is fatal: a predictable session
		// secret would let anyone mint tokens.
		panic(fmt.Sprintf("cannot generate %s: %v", name, err))
	}
	// 0600: the secret is a credential, not shared configuration.
	if err := os.WriteFile(path, []byte(secret), 0o600); err != nil {
		fmt.Printf("warning: cannot persist %s to %s: %v\n", name, path, err)
		return secret
	}
	return secret
}

// newRandomSecret returns 48 random bytes, base64 encoded.
func newRandomSecret() (string, error) {
	buffer := make([]byte, 48)
	if _, err := rand.Read(buffer); err != nil {
		return "", err
	}
	return base64.StdEncoding.EncodeToString(buffer), nil
}
