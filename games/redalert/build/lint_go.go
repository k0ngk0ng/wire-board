package main

import (
	"encoding/json"
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

type lintInput struct {
	File    string `json:"file"`
	Source  string `json:"source"`
	Host    bool   `json:"host"`
	Package string `json:"package"`
}

func unquantizedFloat(expression ast.Expr) bool {
	if call, ok := expression.(*ast.CallExpr); ok {
		if name, ok := call.Fun.(*ast.Ident); ok && (name.Name == "int" || name.Name == "int64" || name.Name == "uint64" || name.Name == "uint32") {
			return false
		}
	}
	found := false
	ast.Inspect(expression, func(node ast.Node) bool {
		if name, ok := node.(*ast.Ident); ok && (name.Name == "float32" || name.Name == "float64") {
			found = true
		}
		return true
	})
	return found
}

func main() {
	var input lintInput
	json.NewDecoder(os.Stdin).Decode(&input)
	issues := []string{}
	file, err := parser.ParseFile(token.NewFileSet(), input.File, input.Source, parser.ParseComments)
	if err != nil {
		issues = append(issues, "syntax")
	} else {
		if len(file.Comments) != 0 {
			issues = append(issues, "no-comments")
		}
		expected := "engine"
		if filepath.Base(filepath.Dir(input.File)) == "server" {
			expected = "redalert"
		}
		if filepath.Base(filepath.Dir(input.File)) == "build" || strings.Contains(filepath.ToSlash(input.File), "/cmd/") {
			expected = "main"
		}
		if input.Host {
			expected = input.Package
		}
		if file.Name.Name != expected && !(expected == "engine" && strings.HasSuffix(input.File, "_test.go") && file.Name.Name == "engine_test") {
			issues = append(issues, "package-directory")
		}
		binding := func(name string) {
			if name != "_" && !regexp.MustCompile(`^[A-Za-z][A-Za-z0-9]*$`).MatchString(name) {
				issues = append(issues, "camel-case-binding")
			}
		}
		ast.Inspect(file, func(node ast.Node) bool {
			switch current := node.(type) {
			case *ast.FuncDecl:
				binding(current.Name.Name)
			case *ast.ValueSpec:
				for _, name := range current.Names {
					binding(name.Name)
				}
			case *ast.TypeSpec:
				binding(current.Name.Name)
			case *ast.Field:
				for _, name := range current.Names {
					binding(name.Name)
				}
			case *ast.AssignStmt:
				if current.Tok == token.DEFINE {
					for _, expression := range current.Lhs {
						if name, ok := expression.(*ast.Ident); ok {
							binding(name.Name)
						}
					}
				}
			case *ast.RangeStmt:
				if current.Tok == token.DEFINE {
					for _, expression := range []ast.Expr{current.Key, current.Value} {
						if name, ok := expression.(*ast.Ident); ok {
							binding(name.Name)
						}
					}
				}
			case *ast.Ident:
				if !input.Host && (current.Name == "float32" || current.Name == "float64") || current.Name == "complex64" || current.Name == "complex128" {
					issues = append(issues, "integer-business-number")
				}
			case *ast.BinaryExpr:
				if input.Host && current.Op >= token.EQL && current.Op <= token.GEQ && (unquantizedFloat(current.X) || unquantizedFloat(current.Y)) {
					issues = append(issues, "integer-business-number")
				}
			case *ast.BasicLit:
				if current.Kind == token.FLOAT || current.Kind == token.IMAG {
					issues = append(issues, "integer-business-number")
				}
			case *ast.ImportSpec:
				value, _ := strconv.Unquote(current.Path.Value)
				if value == "unsafe" || strings.HasPrefix(value, "github.com/k0ngk0ng/wire-board/games/") && !strings.HasPrefix(value, "github.com/k0ngk0ng/wire-board/games/redalert/") {
					issues = append(issues, "forbidden-import")
				}
			}
			return true
		})
	}
	json.NewEncoder(os.Stdout).Encode(map[string]any{"passed": len(issues) == 0, "issues": issues})
	if len(issues) != 0 {
		os.Exit(1)
	}
}
