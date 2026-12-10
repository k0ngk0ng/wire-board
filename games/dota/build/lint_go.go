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
)

func main() {
	var policy struct {
		GoIdentifier string `json:"goIdentifier"`
	}
	raw, e := os.ReadFile("games/dota/build/source-lint.json")
	if e != nil {
		panic(e)
	}
	if e = json.Unmarshal(raw, &policy); e != nil {
		panic(e)
	}
	source, e := io.ReadAll(os.Stdin)
	if e != nil {
		panic(e)
	}
	tree, e := parser.ParseFile(token.NewFileSet(), os.Args[len(os.Args)-1], source, parser.ParseComments)
	if e != nil {
		fmt.Println(e)
		os.Exit(1)
	}
	found := false
	if len(tree.Comments) > 0 {
		fmt.Println(os.Args[len(os.Args)-1] + ": Go comment")
		found = true
	}
	rule := regexp.MustCompile(policy.GoIdentifier)
	ast.Inspect(tree, func(node ast.Node) bool {
		id, ok := node.(*ast.Ident)
		if ok && !rule.MatchString(id.Name) {
			fmt.Println(os.Args[len(os.Args)-1] + ": invalid Go identifier " + id.Name)
			found = true
		}
		return true
	})
	if found {
		os.Exit(1)
	}
}
