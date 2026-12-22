use std::{
    ffi::{CStr, c_char, c_int},
    panic::{AssertUnwindSafe, catch_unwind},
    path::Path,
    ptr, slice,
};

use oxc_allocator::Allocator;
use oxc_codegen::Codegen;
use oxc_parser::Parser;
use oxc_semantic::SemanticBuilder;
use oxc_span::SourceType;
use oxc_transformer::{TransformOptions, Transformer, TypeScriptOptions};

/// FFI result returned by [`nidium_ts_transpile`].
///
/// Always release this struct with [`nidium_ts_free`].
#[repr(C)]
pub struct NidiumTsResult {
    /// NUL-terminated UTF-8 transpiled JavaScript buffer when `ok != 0`, otherwise NULL.
    pub code: *mut c_char,
    /// Byte length of `code` (excluding the trailing NUL terminator).
    pub code_len: usize,
    /// NUL-terminated UTF-8 error message when `ok == 0`, otherwise NULL.
    pub error: *mut c_char,
    /// Byte length of `error` (excluding the trailing NUL terminator).
    pub error_len: usize,
    /// `1` on success, `0` on failure.
    pub ok: c_int,
}

impl NidiumTsResult {
    fn success(code: String) -> Self {
        let (ptr, len) = alloc_c_buffer(code);
        Self {
            code: ptr,
            code_len: len,
            error: ptr::null_mut(),
            error_len: 0,
            ok: 1,
        }
    }

    fn failure(error: String) -> Self {
        let (ptr, len) = alloc_c_buffer(error);
        Self {
            code: ptr::null_mut(),
            code_len: 0,
            error: ptr,
            error_len: len,
            ok: 0,
        }
    }
}

/// Allocates a NUL-terminated heap buffer owned by Rust with exact size `s.len() + 1`.
///
/// Using `Box<[u8]>` paired with the stored length avoids `CString::from_raw`'s
/// `strlen` scan and remains memory-safe even if the string contains interior NUL bytes.
fn alloc_c_buffer(s: String) -> (*mut c_char, usize) {
    let len = s.len();
    let mut bytes = s.into_bytes();
    bytes.push(0);
    let boxed: Box<[u8]> = bytes.into_boxed_slice();
    let ptr = Box::into_raw(boxed) as *mut c_char;
    (ptr, len)
}

/// Frees a buffer previously allocated by [`alloc_c_buffer`].
///
/// # Safety
/// `ptr` must be either NULL or a pointer previously returned by `alloc_c_buffer`
/// with the exact matching `len`, and must not be freed more than once.
unsafe fn free_c_buffer(ptr: *mut c_char, len: usize) {
    if !ptr.is_null() {
        let slice_ptr = ptr::slice_from_raw_parts_mut(ptr as *mut u8, len + 1);
        drop(unsafe { Box::from_raw(slice_ptr) });
    }
}

/// Detects the Oxc [`SourceType`] from a filename, treating `.nts` as TypeScript
/// and falling back to [`SourceType::ts`] for unknown or missing extensions.
pub fn detect_source_type(filename: &str) -> SourceType {
    let path = Path::new(filename);

    if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
        if ext.eq_ignore_ascii_case("nts") {
            return SourceType::ts();
        }
        if ext.eq_ignore_ascii_case("ntsx") {
            return SourceType::tsx();
        }
    }

    if let Ok(source_type) = SourceType::from_path(path) {
        return source_type;
    }

    // Handle uppercase standard extensions such as `.TS`, `.TSX`, `.MTS`, `.CTS`.
    if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
        let lower = ext.to_ascii_lowercase();
        if let Ok(source_type) = SourceType::from_extension(&lower) {
            return source_type;
        }
    }

    SourceType::ts()
}

/// What the name of a `<script setup>` ends with: its template uses names the code doesn't.
const SETUP_SUFFIX: &str = "?setup";

/// Transpiles TypeScript/TSX/JavaScript source code into clean JavaScript.
///
/// An import nothing in the code uses is a type for TypeScript, and is removed; the one of a
/// `<script setup>` (a filename that ends with `?setup`) is kept: its template can use it.
///
/// Preserves both ES modules (`import`/`export`) and CommonJS/script syntax
/// (`require`, top-level statements) without wrapping.
pub fn transpile_str(source: &str, filename: &str) -> Result<String, String> {
    let effective_filename = if filename.is_empty() {
        "input.ts"
    } else {
        filename
    };
    let (effective_filename, setup) = match effective_filename.strip_suffix(SETUP_SUFFIX) {
        Some(name) => (name, true),
        None => (effective_filename, false),
    };
    let source_type = detect_source_type(effective_filename);

    let allocator = Allocator::default();
    let parser_ret = Parser::new(&allocator, source, source_type).parse();

    if parser_ret.fatal_error || !parser_ret.diagnostics.is_empty() {
        let msg = parser_ret
            .diagnostics
            .into_vec()
            .into_iter()
            .map(|d| d.render_with_source_code(source))
            .collect::<Vec<_>>()
            .join("\n");
        let msg = if msg.is_empty() {
            format!("{effective_filename}: fatal parse error")
        } else {
            format!("{effective_filename}:\n{msg}")
        };
        return Err(msg);
    }

    let mut program = parser_ret.program;

    let semantic_ret = SemanticBuilder::new_compiler()
        .with_excess_capacity(2.0)
        .with_enum_eval(true)
        .build(&program);

    if semantic_ret.diagnostics.has_errors() {
        let msg = semantic_ret
            .diagnostics
            .errors()
            .cloned()
            .map(|d| d.render_with_source_code(source))
            .collect::<Vec<_>>()
            .join("\n");
        return Err(format!("{effective_filename}:\n{msg}"));
    }

    let scoping = semantic_ret.semantic.into_scoping();

    let mut options = TransformOptions::default();
    options.typescript = TypeScriptOptions {
        allow_namespaces: true,
        allow_declare_fields: true,
        optimize_const_enums: true,
        only_remove_type_imports: setup,
        ..TypeScriptOptions::default()
    };

    let transform_ret = Transformer::new(&allocator, Path::new(effective_filename), &options)
        .build_with_scoping(scoping, &mut program);

    if transform_ret.diagnostics.has_errors() {
        let msg = transform_ret
            .diagnostics
            .errors()
            .cloned()
            .map(|d| d.render_with_source_code(source))
            .collect::<Vec<_>>()
            .join("\n");
        return Err(format!("{effective_filename}:\n{msg}"));
    }

    let codegen_ret = Codegen::new().build(&program);
    Ok(codegen_ret.code)
}

/// Transpiles TypeScript source code into JavaScript.
///
/// # Safety
/// - If `source_len > 0`, `source` must point to at least `source_len` readable bytes.
/// - If `filename` is non-NULL, it must point to a valid NUL-terminated C string.
/// - The returned [`NidiumTsResult`] must be freed with [`nidium_ts_free`].
#[unsafe(no_mangle)]
pub unsafe extern "C" fn nidium_ts_transpile(
    source: *const c_char,
    source_len: usize,
    filename: *const c_char,
) -> NidiumTsResult {
    let result = catch_unwind(AssertUnwindSafe(|| {
        let source_str = if source.is_null() {
            if source_len == 0 {
                ""
            } else {
                return NidiumTsResult::failure(
                    "nidium_ts_transpile: null source pointer with non-zero length".to_string(),
                );
            }
        } else {
            let bytes = unsafe { slice::from_raw_parts(source as *const u8, source_len) };
            match std::str::from_utf8(bytes) {
                Ok(s) => s,
                Err(e) => {
                    return NidiumTsResult::failure(format!(
                        "nidium_ts_transpile: invalid UTF-8 source: {e}"
                    ));
                }
            }
        };

        let filename_cow = if filename.is_null() {
            std::borrow::Cow::Borrowed("input.ts")
        } else {
            unsafe { CStr::from_ptr(filename) }.to_string_lossy()
        };

        match transpile_str(source_str, filename_cow.as_ref()) {
            Ok(code) => NidiumTsResult::success(code),
            Err(err) => NidiumTsResult::failure(err),
        }
    }));

    match result {
        Ok(res) => res,
        Err(payload) => {
            let panic_msg = if let Some(s) = payload.downcast_ref::<&str>() {
                (*s).to_string()
            } else if let Some(s) = payload.downcast_ref::<String>() {
                s.clone()
            } else {
                "unknown internal panic".to_string()
            };
            NidiumTsResult::failure(format!("nidium_ts_transpile panicked: {panic_msg}"))
        }
    }
}

/// Frees buffers owned by a [`NidiumTsResult`] returned from [`nidium_ts_transpile`].
///
/// # Safety
/// `result` must have been returned by [`nidium_ts_transpile`] (or zero-initialized),
/// and must not be freed more than once.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn nidium_ts_free(result: NidiumTsResult) {
    let _ = catch_unwind(AssertUnwindSafe(|| unsafe {
        free_c_buffer(result.code, result.code_len);
        free_c_buffer(result.error, result.error_len);
    }));
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::ffi::CString;
    use std::time::Instant;

    fn ffi_transpile(source: &str, filename: &str) -> Result<String, String> {
        let c_filename = CString::new(filename).unwrap();
        let res = unsafe {
            nidium_ts_transpile(
                source.as_ptr() as *const c_char,
                source.len(),
                c_filename.as_ptr(),
            )
        };

        let out = if res.ok != 0 {
            assert!(!res.code.is_null());
            assert!(res.error.is_null());
            assert_eq!(res.error_len, 0);
            let cstr = unsafe { CStr::from_ptr(res.code) };
            let s = cstr.to_str().unwrap().to_string();
            assert_eq!(s.len(), res.code_len);
            Ok(s)
        } else {
            assert!(res.code.is_null());
            assert_eq!(res.code_len, 0);
            assert!(!res.error.is_null());
            let cstr = unsafe { CStr::from_ptr(res.error) };
            let s = cstr.to_str().unwrap().to_string();
            assert_eq!(s.len(), res.error_len);
            Err(s)
        };

        unsafe { nidium_ts_free(res) };
        out
    }

    #[test]
    fn test_interfaces_and_type_aliases() {
        let src = r#"
            interface User {
                id: number;
                name: string;
                readonly roles?: string[];
            }
            type UserMap = Record<string, User>;
            const u: User = { id: 1, name: "Alice" };
            const m: UserMap = { alice: u };
        "#;
        let out = ffi_transpile(src, "users.ts").unwrap();
        assert!(!out.contains("interface"), "output: {out}");
        assert!(!out.contains("type UserMap"), "output: {out}");
        assert!(!out.contains(": User"), "output: {out}");
        assert!(out.contains("const u = {"));
        assert!(out.contains("const m = { alice: u };"));
    }

    #[test]
    fn test_generics() {
        let src = r#"
            function identity<T extends object | number>(value: T): T {
                return value;
            }
            class Box<T> {
                value: T;
                constructor(v: T) {
                    this.value = v;
                }
            }
            const x = identity<number>(42);
            const b = new Box<string>("hello");
        "#;
        let out = ffi_transpile(src, "generics.ts").unwrap();
        assert!(!out.contains("<T"), "output: {out}");
        assert!(!out.contains("<number>"), "output: {out}");
        assert!(!out.contains("<string>"), "output: {out}");
        assert!(out.contains("function identity(value)"));
        assert!(out.contains("const x = identity(42);"));
        assert!(out.contains("const b = new Box(\"hello\");"));
    }

    #[test]
    fn test_import_and_export_type() {
        let src = r#"
            import type { Foo } from "./foo";
            import { bar, type Baz } from "./bar";
            export type { Foo };
            export interface PublicInfo { ok: boolean; }
            export const result: number = bar(1);
        "#;
        let out = ffi_transpile(src, "mod.ts").unwrap();
        assert!(!out.contains("Foo"), "output: {out}");
        assert!(!out.contains("Baz"), "output: {out}");
        assert!(!out.contains("PublicInfo"), "output: {out}");
        assert!(out.contains("import { bar } from \"./bar\";"), "output: {out}");
        assert!(out.contains("export const result = bar(1);"), "output: {out}");
    }

    #[test]
    fn test_imports_of_a_setup() {
        let src = r#"
            import { ITEMS, type Item } from "./items.ts";
            import type { Store } from "./store.ts";
            const count: number = 1;
        "#;
        let module = ffi_transpile(src, "mod.ts").unwrap();
        assert!(!module.contains("ITEMS"), "output: {module}");
        for name in ["card.nts?setup", "inline.ts?setup"] {
            let setup = ffi_transpile(src, name).unwrap();
            assert!(setup.contains("import { ITEMS } from \"./items.ts\";"), "output: {setup}");
            assert!(!setup.contains("Item }"), "output: {setup}");
            assert!(!setup.contains("Store"), "output: {setup}");
        }
        let error = ffi_transpile("const = 1", "card.nts?setup").unwrap_err();
        assert!(error.starts_with("card.nts:"), "error: {error}");
    }

    #[test]
    fn test_enum_and_const_enum() {
        let src = r#"
            enum Color {
                Red = 1,
                Green,
                Blue = "BLUE",
            }
            const enum Flags {
                None = 0,
                Read = 1,
                Write = 2,
            }
            const c = Color.Green;
            const f = Flags.Read | Flags.Write;
        "#;
        let out = ffi_transpile(src, "enums.ts").unwrap();
        assert!(!out.contains("enum "), "output: {out}");
        assert!(out.contains("Color"), "output: {out}");
        assert!(out.contains("\"BLUE\""), "output: {out}");
        // const enum members are inlined
        assert!(out.contains("1 | 2"), "output: {out}");
    }

    #[test]
    fn test_namespaces() {
        let src = r#"
            namespace Geometry {
                export const PI: number = 3.14159;
                export function area(r: number): number {
                    return PI * r * r;
                }
            }
            const a = Geometry.area(2);
        "#;
        let out = ffi_transpile(src, "ns.ts").unwrap();
        assert!(!out.contains("namespace "), "output: {out}");
        assert!(out.contains("Geometry"), "output: {out}");
        assert!(out.contains("3.14159"), "output: {out}");
    }

    #[test]
    fn test_parameter_properties() {
        let src = r#"
            class Point {
                constructor(
                    public x: number,
                    private readonly y: number,
                    protected label: string = "origin",
                ) {}
            }
            const p = new Point(10, 20);
        "#;
        let out = ffi_transpile(src, "point.ts").unwrap();
        assert!(!out.contains("public "), "output: {out}");
        assert!(!out.contains("private "), "output: {out}");
        assert!(!out.contains("protected "), "output: {out}");
        assert!(!out.contains("readonly "), "output: {out}");
        assert!(out.contains("this.x = x;"), "output: {out}");
        assert!(out.contains("this.y = y;"), "output: {out}");
        assert!(out.contains("this.label = label;"), "output: {out}");
    }

    #[test]
    fn test_as_const_and_satisfies() {
        let src = r##"
            const palette = {
                red: [255, 0, 0],
                green: "#00ff00",
            } as const satisfies Record<string, string | readonly number[]>;
            const raw = ("hello" as unknown) as string;
        "##;
        let out = ffi_transpile(src, "assertions.ts").unwrap();
        assert!(!out.contains("as const"), "output: {out}");
        assert!(!out.contains("satisfies"), "output: {out}");
        assert!(!out.contains("as unknown"), "output: {out}");
        assert!(!out.contains("as string"), "output: {out}");
        assert!(out.contains("const palette = {"), "output: {out}");
        assert!(out.contains("const raw = \"hello\";"), "output: {out}");
    }

    #[test]
    fn test_filenames_ts_mts_tsx_nts() {
        // .ts
        let ts_out = ffi_transpile("const a: number = 1;", "file.ts").unwrap();
        assert!(ts_out.contains("const a = 1;"));

        // .mts (ES module)
        let mts_out =
            ffi_transpile("export const greet = (n: string): string => `hi ${n}`;", "file.mts")
                .unwrap();
        assert!(mts_out.contains("export const greet = (n) => `hi ${n}`;"), "output: {mts_out}");

        // .nts (Nidium TypeScript)
        let nts_src = r#"
            interface Config { port: number; }
            const cfg: Config = { port: 8080 };
            module.exports = cfg;
        "#;
        let nts_out = ffi_transpile(nts_src, "server.nts").unwrap();
        assert!(!nts_out.contains("interface"), "output: {nts_out}");
        assert!(nts_out.contains("const cfg = { port: 8080 };"), "output: {nts_out}");
        assert!(nts_out.contains("module.exports = cfg;"), "output: {nts_out}");

        // .tsx
        let tsx_src = r#"
            interface Props { title: string; }
            export function App({ title }: Props) {
                return <div className="app">{title}</div>;
            }
        "#;
        let tsx_out = ffi_transpile(tsx_src, "App.tsx").unwrap();
        assert!(!tsx_out.contains("interface"), "output: {tsx_out}");
        assert!(!tsx_out.contains("<div"), "output: {tsx_out}");
        assert!(tsx_out.contains("\"div\""), "output: {tsx_out}");
        assert!(tsx_out.contains("export function App"), "output: {tsx_out}");
    }

    #[test]
    fn test_commonjs_and_script_preserved_without_wrapping() {
        let cjs_src = r#"
            const fs = require("fs");
            const count: number = 3;
            function double(n: number): number { return n * 2; }
            module.exports = { fs, val: double(count) };
        "#;
        let out = ffi_transpile(cjs_src, "script.ts").unwrap();
        assert!(out.contains("const fs = require(\"fs\");"), "output: {out}");
        assert!(out.contains("module.exports = {"), "output: {out}");
        assert!(!out.contains("export "), "must not inject ESM exports: {out}");
        assert!(!out.contains("define("), "must not wrap module: {out}");
    }

    #[test]
    fn test_esm_preserved_without_wrapping() {
        let esm_src = r#"
            import { readFileSync } from "fs";
            export function load(path: string): string {
                return readFileSync(path, "utf8");
            }
        "#;
        let out = ffi_transpile(esm_src, "loader.ts").unwrap();
        assert!(out.contains("import { readFileSync } from \"fs\";"), "output: {out}");
        assert!(out.contains("export function load(path)"), "output: {out}");
    }

    #[test]
    fn test_syntax_error_reporting() {
        let bad_src = "const x: number = ;";
        let err = ffi_transpile(bad_src, "broken.ts").unwrap_err();
        assert!(!err.is_empty());
        assert!(err.contains("broken.ts"), "err: {err}");
        assert!(err.contains("Unexpected token"), "err: {err}");
    }

    #[test]
    fn test_exported_const_enum_and_ts_modifiers() {
        let src = r#"
            declare const __NIDIUM_VERSION__: string;
            export const enum Mode {
                Fast = 1,
                Safe = 2,
            }
            abstract class Base {
                abstract compute(x: number): number;
            }
            export class Impl extends Base {
                override compute(x: number): number {
                    const v: number | null = x;
                    return v! + (<number>Mode.Fast);
                }
            }
        "#;
        let out = ffi_transpile(src, "advanced.ts").unwrap();
        assert!(!out.contains("declare "), "output: {out}");
        assert!(!out.contains("abstract "), "output: {out}");
        assert!(!out.contains("override "), "output: {out}");
        assert!(!out.contains("<number>"), "output: {out}");
        assert!(
            out.contains("export let Mode") || out.contains("export var Mode"),
            "exported const enum must remain: {out}"
        );
        assert!(out.contains("return v + 1;"), "output: {out}");
        assert!(out.contains("export class Impl extends Base"), "output: {out}");
    }

    #[test]
    fn test_cts_commonjs_top_level_return() {
        let src = r#"
            const ok: boolean = true;
            if (!ok) return;
            exports.answer = 42 as number;
        "#;
        let out = ffi_transpile(src, "mod.cts").unwrap();
        assert!(out.contains("if (!ok) return;"), "output: {out}");
        assert!(out.contains("exports.answer = 42;"), "output: {out}");
    }

    #[test]
    fn test_null_and_empty_ffi_edge_cases() {
        // Null filename + empty source => ok
        let res = unsafe { nidium_ts_transpile(ptr::null(), 0, ptr::null()) };
        assert_eq!(res.ok, 1);
        assert_eq!(res.code_len, 0);
        assert!(!res.code.is_null());
        unsafe { nidium_ts_free(res) };

        // Null source with non-zero length => error
        let res = unsafe { nidium_ts_transpile(ptr::null(), 10, ptr::null()) };
        assert_eq!(res.ok, 0);
        assert!(!res.error.is_null());
        assert!(res.error_len > 0);
        unsafe { nidium_ts_free(res) };

        // Invalid UTF-8 => error
        let invalid = [0xffu8, 0xfe, 0xfd];
        let res = unsafe {
            nidium_ts_transpile(
                invalid.as_ptr() as *const c_char,
                invalid.len(),
                ptr::null(),
            )
        };
        assert_eq!(res.ok, 0);
        assert!(!res.error.is_null());
        unsafe { nidium_ts_free(res) };
    }

    #[test]
    fn test_benchmark_500_lines() {
        let mut src = String::with_capacity(24 * 1024);
        src.push_str("import type { BaseConfig } from './types';\n");
        src.push_str("export enum Status { Idle = 0, Running = 1, Done = 'DONE' }\n");
        src.push_str("const enum Mask { A = 1, B = 2, C = 4 }\n");
        for i in 0..35 {
            src.push_str(&format!(
                r#"
export interface Item{i}<T = string> {{
    readonly id: number;
    label: T;
    status: Status;
    meta?: Record<string, unknown>;
}}

export class Service{i}<T extends string> {{
    constructor(public readonly name: string, private items: Item{i}<T>[] = []) {{}}
    add(item: Item{i}<T>): number {{
        const flags = (Mask.A | Mask.B) as number;
        const entry = {{ ...item, id: item.id + flags }} satisfies Item{i}<T>;
        this.items.push(entry);
        return this.items.length;
    }}
}}
"#
            ));
        }
        let line_count = src.lines().count();
        assert!(line_count >= 500, "expected >= 500 lines, got {line_count}");

        // Warm up
        let first = transpile_str(&src, "bench.ts").unwrap();
        assert!(!first.contains("interface "));

        let iterations = 100;
        let start = Instant::now();
        for _ in 0..iterations {
            let out = transpile_str(&src, "bench.ts").unwrap();
            std::hint::black_box(out);
        }
        let elapsed = start.elapsed();
        let avg_us = elapsed.as_secs_f64() * 1_000_000.0 / f64::from(iterations);
        eprintln!(
            "Benchmark ({line_count} lines, {} bytes): avg {avg_us:.1} us/file over {iterations} runs",
            src.len()
        );
    }
}
