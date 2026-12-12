package main

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"regexp"
	"strconv"
	"strings"
)

type sourceInput struct {
	Retained string
	File     string
	Source   string
}

func main() {
	var inputs []sourceInput
	if err := json.NewDecoder(os.Stdin).Decode(&inputs); err != nil {
		panic(err)
	}
	results := make([][]string, len(inputs))
	pattern := regexp.MustCompile(`^(?:[A-Za-z][A-Za-z0-9]*|_)$`)
	localDirectory := regexp.MustCompile(`(?:^|/)\.local/([^/]+)(?:/|$)`)
	for index, input := range inputs {
		issues := []string{}
		file, err := parser.ParseFile(token.NewFileSet(), input.File, input.Source, parser.ParseComments|parser.AllErrors)
		if err != nil {
			issues = append(issues, "invalid Go syntax")
		}
		if file != nil {
			parts := strings.Split(input.File, "/")
			directory := parts[len(parts)-2]
			packages := map[string]string{"server": "yuyuhakusho", "engine": "engine", "sessiontick": "sessiontick", "runtimebridge": "runtimebridge", "platform-client-wasm": "main", "platformtest": "platformtest", "build": "main", "gametest": "gametest"}
			if file.Name.Name != packages[directory] {
				issues = append(issues, "package differs from directory")
			}
			if len(file.Comments) != 0 {
				digest := sha256.New()
				for _, group := range file.Comments {
					for _, comment := range group.List {
						fmt.Fprintln(digest, comment.Text)
					}
				}
				if input.Retained != fmt.Sprintf("%x", digest.Sum(nil)) {
					issues = append(issues, "prohibited code comment")
				}
			}
			ast.Inspect(file, func(node ast.Node) bool {
				if literal, ok := node.(*ast.BasicLit); ok && literal.Kind == token.STRING && input.File != "games/yuyuhakusho/build/lint_go.go" {
					value, _ := strconv.Unquote(literal.Value)
					local := localDirectory.FindStringSubmatch(value)
					if strings.HasPrefix(value, "../verification/") || len(local) > 1 && local[1] != "yuyuhakusho" {
						issues = append(issues, "prohibited output directory")
					}
				}
				if identifier, ok := node.(*ast.Ident); ok && !pattern.MatchString(identifier.Name) {
					issues = append(issues, "invalid Go identifier: "+identifier.Name)
				}
				return true
			})
			for _, imported := range file.Imports {
				name, _ := strconv.Unquote(imported.Path.Value)
				if name == "unsafe" || imported.Name != nil && imported.Name.Name == "." {
					issues = append(issues, "prohibited import")
				}
				if strings.Contains(name, "/wire-board/games/") && !strings.Contains(name, "/wire-board/games/yuyuhakusho/") && !(input.File == "internal/gametest/controller_gamepad_browser_test.go" && strings.HasPrefix(name, "github.com/k0ngk0ng/wire-board/games/contra/")) {
					issues = append(issues, "prohibited cross-game import")
				}
			}
		}
		results[index] = issues
	}
	if err := json.NewEncoder(os.Stdout).Encode(results); err != nil {
		panic(err)
	}
}
