package studio

import (
	"bytes"
	"go/ast"
	"go/parser"
	"go/token"
	"strconv"
	"strings"
)

func protectedWorkspaceFile(source, name string) bool {
	root := "games/" + source + "/"
	return name == "LICENSE" || name == "docs/THIRD_PARTY.md" || name == root+"server/module_test.go" ||
		name != "rules/"+source+".md" && Guidance(source, name) ||
		strings.HasPrefix(name, "internal/") || strings.HasPrefix(name, "web/") ||
		strings.HasSuffix(name, "/assets/studio-assets.json") || strings.Contains(name, "/shared/poker/") ||
		strings.HasSuffix(name, "/web/Cover.tsx") || strings.HasSuffix(name, "/assets/art.ts") ||
		strings.Contains(name, "/licenses/") || strings.Contains(name, "/tests/") || strings.Contains(name, "/assets/public/")
}

func requiredWorkspaceFile(source, name string) bool {
	root := "games/" + source + "/"
	return protectedWorkspaceFile(source, name) || name == "studio.json" || name == root+"server/module.go" ||
		name == root+"web/module.tsx" || name == root+"web/catalog.tsx"
}

func workspaceRuleTest(source, name string) bool {
	return strings.HasPrefix(name, "games/"+source+"/server/") && strings.HasSuffix(name, "_test.go") && name != "games/"+source+"/server/module_test.go"
}

func changedWorkspaceRuleTest(original, next *Project) bool {
	for name, raw := range original.Files {
		if workspaceRuleTest(next.Meta.Source, name) && !bytes.Equal(raw, next.Files[name]) {
			return true
		}
	}
	return false
}

func hasAuthorRuleTest(original, next *Project) bool {
	for name, raw := range next.Files {
		if !workspaceRuleTest(next.Meta.Source, name) || bytes.Equal(raw, original.Files[name]) {
			continue
		}
		file, err := parser.ParseFile(token.NewFileSet(), name, raw, 0)
		if err != nil {
			continue
		}
		testingName := ""
		for _, imported := range file.Imports {
			path, err := strconv.Unquote(imported.Path.Value)
			if err == nil && path == "testing" {
				testingName = "testing"
				if imported.Name != nil {
					testingName = imported.Name.Name
				}
			}
		}
		if testingName == "" || testingName == "." || testingName == "_" {
			continue
		}
		for _, declaration := range file.Decls {
			fn, ok := declaration.(*ast.FuncDecl)
			if !ok || fn.Recv != nil || fn.Body == nil || !strings.HasPrefix(fn.Name.Name, "Test") || len(fn.Name.Name) < 5 || fn.Name.Name[4] >= 'a' && fn.Name.Name[4] <= 'z' || fn.Type.Results != nil || fn.Type.TypeParams != nil || len(fn.Type.Params.List) != 1 {
				continue
			}
			parameter := fn.Type.Params.List[0]
			if len(parameter.Names) > 1 {
				continue
			}
			pointer, ok := parameter.Type.(*ast.StarExpr)
			if !ok {
				continue
			}
			selector, ok := pointer.X.(*ast.SelectorExpr)
			if !ok || selector.Sel.Name != "T" {
				continue
			}
			owner, ok := selector.X.(*ast.Ident)
			if ok && owner.Name == testingName {
				return true
			}
		}
	}
	return false
}
