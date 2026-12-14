// A file's text, which Vite reads in for an import ending `?raw`. Not a module, so the wildcard declares every such file.
declare module '*.sql?raw' {
    const text: string;
    export default text;
}
