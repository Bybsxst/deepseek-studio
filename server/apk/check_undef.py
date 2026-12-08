"""静态检查：模块里被读取但既没定义也没导入的全局名。"""
import ast, builtins, os, sys

def module_globals(path):
    src = open(path, encoding="utf-8").read()
    tree = ast.parse(src)
    defined = set()
    imported = set()
    for n in tree.body:
        if isinstance(n, (ast.FunctionDef, ast.ClassDef)):
            defined.add(n.name)
        elif isinstance(n, ast.Assign):
            for t in n.targets:
                for sub in ast.walk(t):
                    if isinstance(sub, ast.Name):
                        defined.add(sub.id)
        elif isinstance(n, ast.AnnAssign) and isinstance(n.target, ast.Name):
            defined.add(n.target.id)
        elif isinstance(n, ast.Import):
            for a in n.names:
                imported.add((a.asname or a.name.split(".")[0]))
        elif isinstance(n, ast.ImportFrom):
            for a in n.names:
                imported.add(a.asname or a.name)
    return tree, defined | imported

def local_names(node):
    out = set()
    for sub in ast.walk(node):
        if isinstance(sub, ast.Name) and isinstance(sub.ctx, (ast.Store, ast.Del)):
            out.add(sub.id)
        if isinstance(sub, ast.arg):
            out.add(sub.arg)
        if isinstance(sub, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            out.add(sub.name)
        if isinstance(sub, ast.ExceptHandler) and sub.name:
            out.add(sub.name)
        if isinstance(sub, (ast.comprehension,)):
            for t in ast.walk(sub.target):
                if isinstance(t, ast.Name): out.add(t.id)
        if isinstance(sub, ast.Global):
            out.update(sub.names)
    return out

fails = 0
for name in sorted(os.listdir(".")):
    if not name.endswith(".py") or name == "check_undef.py":
        continue
    tree, top = module_globals(name)
    missing = {}
    for node in ast.walk(tree):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda)):
            body_locals = local_names(node)
            for sub in ast.walk(node):
                if isinstance(sub, ast.Name) and isinstance(sub.ctx, ast.Load):
                    nm = sub.id
                    if nm in body_locals or nm in top or hasattr(builtins, nm):
                        continue
                    missing.setdefault(nm, 0)
                    missing[nm] += 1
    if missing:
        fails += 1
        print("%-16s %s" % (name, ", ".join("%s×%d" % (k, v) for k, v in sorted(missing.items()))))
print("FAIL_MODULES", fails)
sys.exit(1 if fails else 0)
