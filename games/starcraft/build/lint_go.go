package main

import (
	"encoding/json"
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"io"
	"os"
	"regexp"
	"strconv"
	"strings"
)

func main() {
	source, err := io.ReadAll(os.Stdin)
	if err != nil {
		panic(err)
	}
	var policy struct {
		Identifier string   `json:"goIdentifier"`
		Forbidden  []string `json:"goForbiddenImports"`
	}
	config, err := os.ReadFile("games/starcraft/build/lint-policy.json")
	if err != nil || json.Unmarshal(config, &policy) != nil {
		panic("source policy missing")
	}
	file, err := parser.ParseFile(token.NewFileSet(), os.Args[1], source, parser.ParseComments)
	issues := []string{}
	if err != nil {
		issues = append(issues, "Go syntax")
	} else {
		if len(file.Comments) != 0 {
			issues = append(issues, "Go comment")
		}
		identifier := regexp.MustCompile(policy.Identifier)
		ast.Inspect(file, func(node ast.Node) bool {
			switch value := node.(type) {
			case *ast.Ident:
				if value.Name != "_" && value != file.Name && !identifier.MatchString(value.Name) {
					issues = append(issues, "Go identifier "+value.Name)
				}
			case *ast.BasicLit:
				if value.Kind == token.STRING {
					text, _ := strconv.Unquote(value.Value)
					if len(text) > 7 && strings.HasPrefix(text, ".local/") && !strings.HasPrefix(text, ".local/starcraft/") {
						issues = append(issues, "Go output outside game")
					}
				}
			case *ast.ImportSpec:
				name, _ := strconv.Unquote(value.Path.Value)
				for _, forbidden := range policy.Forbidden {
					if name == forbidden && strings.HasPrefix(os.Args[1], "server/") {
						issues = append(issues, "Go forbidden runtime import")
					}
				}
			}
			return true
		})
	}
	if len(issues) > 0 {
		fmt.Println(strings.Join(issues, "; "))
		os.Exit(1)
	}
}
