// Explains the messages of the Go compiler, and of programs that crash, in
// plain words. It works without the tutor and without internet.

const PACKAGES = ["bufio", "bytes", "errors", "fmt", "io", "maps", "math", "net", "os", "path", "regexp", "slices", "sort", "strconv", "strings", "sync", "testing", "time", "unicode"];
const OTHERS = { http: "net/http", rand: "math/rand", json: "encoding/json", template: "html/template", filepath: "path/filepath", httptest: "net/http/httptest", utf8: "unicode/utf8", context: "context", z01: "github.com/01-edu/z01" };

const plain = (t) => t.replace(/^untyped (\w+) constant.*/, "$1").replace(/^(?:constant|variable|value) of (?:\w+ )?type (.*)/, "$1");
const isNumber = (t) => /^(u?int(8|16|32|64)?|float(32|64)|byte|rune|uintptr)$/.test(t);

// change says how to turn a value of one type into another.
function change(from, to, value) {
  const v = /^[\w.[\]()]+$/.test(value) ? value : "value";
  if (from === "string" && isNumber(to) && value.startsWith('"')) return " Numbers are written without quotation marks.";
  if (to === "*" + from) return ` A pointer is wanted: write \`&${v}\` to pass its address.`;
  if (from === "*" + to) return ` The value is wanted, not the pointer: write \`${value.startsWith("&") ? value.slice(1) : "*" + v}\`.`;
  if (from === "float" && isNumber(to)) return " A whole number type cannot hold a part after the point.";
  if (isNumber(from) && isNumber(to)) return ` Convert it: \`${to}(${v})\`.`;
  if (isNumber(from) && to === "string") return ` To write a number as text, use \`strconv.Itoa(${v})\` or \`fmt.Sprint(${v})\`.`;
  if (from === "string" && isNumber(to)) return ` To read a number from text, use \`strconv.Atoi(${v})\`. It gives the number and an error.`;
  if (from === "string" && to === "[]rune" || from === "string" && to === "[]byte") return ` Convert it: \`${to}(${v})\`.`;
  if ((from === "rune" || from === "byte") && to === "string") return ` Convert it: \`string(${v})\`.`;
  return "";
}

const where = { "variable declaration": "this variable", assignment: "this variable", "return statement": "the result of this function" };

// Each rule is a pattern and the words for it. source is the line of code.
const COMPILER = [
  [/^declared and not used: (\w+)/, ([, x]) => `You made the variable \`${x}\` but never use it. Go does not allow that. Use it, or remove it. If you need only the other results of a call, write \`_\` in place of \`${x}\`.`],
  [/^"([^"]+)" imported and not used/, ([, p]) => `You import \`${p}\` but use nothing from it. Remove the import, or use the package.`],
  [/^undefined: (\w+)\.(\w+) \(but have (\w+)\)/, ([, p, , have]) => `Names that a package shares start with a capital letter. Write \`${p}.${have}\`.`],
  [/^undefined: (\w+)\.(\w+)/, ([, p, n]) => `The package \`${p}\` has nothing called \`${n}\`. Check the spelling.`],
  [/^undefined: (\w+)/, ([, x], { code }) => {
    const path = PACKAGES.includes(x) ? x : OTHERS[x];
    if (path) return `\`${x}\` is a package that you did not import. Add \`import "${path}"\` at the top.`;
    const other = [...new Set(code.match(/[A-Za-z_]\w*/g) ?? [])].find((w) => w !== x && w.toLowerCase() === x.toLowerCase());
    if (other) return `Go knows \`${other}\`, but not \`${x}\`. Capital and small letters are different.`;
    return `Go does not know the name \`${x}\` here. Check the spelling. If you made it inside \`{ }\`, it exists only there. If it is new, make it first with \`${x} := ...\`.`;
  }],
  [/^cannot use nil as (.+) value/, ([, t]) => `\`${t}\` cannot be \`nil\`. Only pointers, slices, maps, channels, functions and interfaces can.${isNumber(t) ? " Use `0`." : t === "string" ? ' Use `""`.' : ""}`],
  [/^cannot use (.+) \(untyped int constant\) as (\S+) value in .*\(overflows\)/, ([, v, t]) => `\`${v}\` is too large for \`${t}\`. Use a larger type, like \`int\`.`],
  [/does not implement (\S+) \(method (\w+) has pointer receiver\)/, ([, i, m]) => `The method \`${m}\` belongs to the pointer, not to the value. Put \`&\` in front of the value to give \`${i}\` a pointer.`],
  [/: (\S+) does not implement (\S+) \(missing method (\w+)\)/, ([, t, i, m]) => `Everything that is used as \`${i}\` must have the method \`${m}\`, and \`${t}\` does not have it. Add it, with exactly the name, parameters and results that \`${i}\` asks for.`],
  [/: (\S+) does not implement (\S+) \(wrong type for method (\w+)\)/, ([, t, i, m]) => `\`${t}\` has a method \`${m}\`, but its parameters or results are not the ones that \`${i}\` asks for.`],
  [/^cannot use (.+) \(((?:untyped|variable|constant|value) .+?)\) as (.+?) value in (variable declaration|assignment|return statement|argument to (\S+))/, ([, v, from, to, place, fn]) => {
    const t = plain(from);
    return `\`${v}\` is ${t === "string" ? "text" : `of type \`${t}\``}, but ${fn ? `\`${fn}\`` : where[place]} needs \`${to}\`.${change(t, to, v)}`;
  }],
  [/mismatched types (.+) and (.+)\)/, ([, a, b]) => {
    const [x, y] = [a, b].map((t) => t.replace("untyped ", ""));
    const text = x === "string" || y === "string";
    return `Both sides must have the same type, and here they are \`${x}\` and \`${y}\`.${text ? " To join a number to text, turn it into text first with `strconv.Itoa` or `fmt.Sprint`." : isNumber(x) && isNumber(y) ? ` Convert one of them, for example with \`${y}(...)\`.` : ""}`;
  }],
  [/^missing return/, () => "This function promises a result, but there is a way to reach its end without a `return`. Add a `return` at the end, for when none of the conditions above was true."],
  [/^no new variables on left side of :=/, () => "`:=` makes a new variable, and this one exists already. Use `=` to change it."],
  [/^assignment mismatch: (\d+) variables? but (.+) returns? (\d+) values?/, ([, n, f, m]) => `\`${f}\` gives ${m} results, so there must be ${m} names on the left, not ${n}.${m === "2" && n === "1" ? " The second one is often an error: `value, err := ...`." : ""}`],
  [/^assignment mismatch: (\d+) variables? but (\d+) values?/, ([, n, m]) => `There ${n === "1" ? "is 1 name" : `are ${n} names`} on the left and ${m === "1" ? "1 value" : `${m} values`} on the right. The numbers must be the same.`],
  [/^not enough arguments in call to (\S+)/, ([, f]) => `\`${f}\` needs more values between its brackets. Under **want** is what it takes, and under **have** what you gave.`],
  [/^too many arguments in call to (\S+)/, ([, f]) => `\`${f}\` takes fewer values than you gave. Under **want** is what it takes, and under **have** what you gave.`],
  [/^too many return values/, () => "The function returns more than it promises. Write the type of each result after the brackets of the function, like `func f() int`."],
  [/^not enough return values/, () => "The function promises more results than this `return` gives. When there is no error to return, give `nil` for it."],
  [/^(.+) undefined \(type (.+) has no field or method (\w+), but does have (?:field|method) (\w+)\)/, ([, , t, , have]) => `\`${t}\` has \`${have}\`. Capital and small letters are different.`],
  [/^(.+) undefined \(type (.+) has no field or method (\w+)\)/, ([, , t, n]) => t.startsWith("**") ? `This is a pointer to a pointer. Follow the first one with \`*\` in brackets, like \`(*p).${n}\`.` : `\`${t}\` has no field and no method called \`${n}\`. Check the spelling, and the type of the value before the point.`],
  [/^cannot assign to (.+) \(neither addressable nor a map index expression\)/, ([, x], { code }) => {
    if (new RegExp(`\\bconst\\b[^\\n]*\\b${x.replace(/\W/g, "\\$&")}\\b`).test(code)) return `\`${x}\` is a constant, so it can never change. Make it a variable with \`var\` or \`:=\`.`;
    if (/\[.*\]$/.test(x)) return "The letters of a string cannot be changed one by one. Make a slice with `[]rune(s)`, change that, and turn it back with `string(...)`.";
    return `\`${x}\` is not something you can store a value in.`;
  }],
  [/^cannot assign to struct field (.+) in map/, () => "A struct inside a map cannot be changed in place. Take it out, change it, and put it back, or keep pointers in the map."],
  [/^non-boolean condition in (if|for) statement/, ([, k]) => `The question after \`${k}\` must be true or false. Go does not treat a number as true. Write a comparison, like \`x != 0\`.`],
  [/cannot use assignment .+ as value/, () => "One `=` stores a value. To ask whether two values are the same, write `==`."],
  [/^(\S+) redeclared in this block/, ([, x]) => x === "main" ? "There are two functions called `main`. A program has only one." : `The name \`${x}\` is used twice. Rename or remove one of them.`],
  [/^break is not in a loop/, () => "`break` leaves a loop, a `switch` or a `select`, and there is none around this line."],
  [/^continue is not in a loop/, () => "`continue` goes to the next round of a loop, and there is no loop around this line."],
  [/index (\S+) out of bounds \[0:(\d+)\]/, ([, i, n]) => `It has ${n} items, with the numbers 0 to ${Number(n) - 1}, so there is no item ${i}.`],
  [/^invalid operation: division by zero/, () => "Nothing can be divided by 0."],
  [/^append\((\w+).*is not used/, ([, s]) => `\`append\` gives back the new slice. Keep it: \`${s} = append(${s}, ...)\`.`],
  [/^(.+) \(.*\) is not used/, ([, x]) => `This works out \`${x}\` and then throws it away. Store it in a variable, print it, or remove the line.`],
  [/^invalid append: argument must be a slice/, () => "`append` adds to a slice, and the first value here is not a slice."],
  [/^newline in string/, () => 'A text in `"` must end on the same line. The closing `"` is missing.'],
  [/^more than one character in rune literal/, () => 'Single quotes hold exactly one character. For text, use double quotes: `"`.'],
  [/function main is undeclared in the main package/, () => "A program starts at `func main()`, and there is none. Add it, or check its spelling."],
  [/no required module provides package (\S+?);?(?: |$)/, ([, p]) => `\`${p}\` is a package of other people. Only the standard library and \`z01\` are here. Use it on your own computer, after \`go get ${p}\`.`],
  [/package (\S+) is not in std/, ([, p]) => `Go has no package called \`${p}\`. Check the spelling.`],
  [/unexpected newline in argument list; possibly missing comma or \)/, () => "A closing `)` is missing. When the brackets go over several lines, each line in them ends with a comma."],
  [/unexpected newline in composite literal; possibly missing comma or }/, () => "When a list goes over several lines, every line ends with a comma, also the last one."],
  [/unexpected semicolon or newline before \{/, () => "The `{` must be on the same line as the `func`, not on a line of its own."],
  [/unexpected newline, expected \{ after (if|for|switch) clause/, ([, k]) => `The \`{\` must be on the same line as the \`${k}\`.`],
  [/unexpected keyword else/, () => "`else` must be on the same line as the `}` before it: `} else {`."],
  [/non-declaration statement outside function body/, (_, { source }) => /:=/.test(source) ? "`:=` works only inside a function. Outside, write `var x = 1`." : "This line is outside every function. Move it into one, and check that a `}` above does not close the function too early."],
  [/unexpected \+\+|unexpected --/, () => "`x++` is a line of its own in Go. It has no value, so it cannot stand inside something else. The parts of a `for` are separated by `;`."],
  [/unexpected name (\w+) at end of statement/, (_, { source }) => /^\s*while\b/.test(source) ? "Go has no `while`. Use `for` with a condition: `for x < 10 {`." : "Two things stand next to each other with nothing between them. A comma, a point or an operator is missing, or a word is spelled wrong."],
  [/unexpected EOF, expected }/, () => "The file ends, but a `{` is still open. Add the missing `}`. **Format** helps you see where."],
  [/^syntax error: unexpected (.+), expected (.+)/, ([, a, b]) => `Go expected ${b} here and found ${a}. Look at this line and the end of the line above: a bracket, a comma or a word is missing or extra.`],
  [/^syntax error/, () => "Go cannot read this line. Look at it and at the end of the line above: a bracket, a comma or a quotation mark is missing or extra."],
  [/^invalid character U\+\w+ '(.)'/, ([, c]) => c === "?" ? "Go has no `? :`. Use `if` and `else`." : /[“”‘’]/.test(c) ? "These quotation marks come from a text program. Type `\"` on the keyboard." : `The character \`${c}\` has no meaning in Go code.`],
  [/^expected 'package'/, () => "A Go file starts with `package main`."],
  [/^cannot range over (\w+) \((?:variable|constant|value) of type (.+)\)/, ([, x, t]) => `\`range\` goes over slices, arrays, strings, maps, channels, functions and whole numbers. \`${x}\` is of type \`${t}\`.`],
  [/cannot call .*: (.+) is not a function/, () => "Brackets `( )` call a function, and this is not one. Maybe a variable has the same name as the function."],
  [/^cannot convert (.+) \(.*type string\) to type (\w+)/, ([, x, t]) => isNumber(t) ? `Text does not turn into a number like this. Use \`strconv.Atoi(${x})\`. It gives the number and an error.` : ""],
  [/^cannot convert/, () => "There is no direct way to turn the one type into the other."],
  [/\(no value\) used as value/, () => "This function gives nothing back, so there is nothing to store or to print. Call it on a line of its own, or let it return something."],
  [/cannot indirect (\w+)/, ([, x]) => `\`*${x}\` follows a pointer, and \`${x}\` is not a pointer. Leave out the \`*\`.`],
  [/^duplicate case (.+) \(/, ([, x]) => `\`${x}\` has two cases. Only the first could ever run.`],
  [/can only be compared to nil/, () => "Slices, maps and functions cannot be compared with `==`. Compare them item by item, or use `slices.Equal` or `maps.Equal`."],
  [/^label (\w+) defined and not used/, ([, l]) => `Nothing goes to the label \`${l}\`. Use it, as in \`break ${l}\`, or remove it.`],
  [/^duplicate field name (\w+)/, ([, f]) => `The field \`${f}\` gets a value twice.`],
  [/^unknown field (\w+) in struct literal of type (\S+)/, ([, f, t]) => `\`${t}\` has no field called \`${f}\`. Check the spelling, with capital and small letters.`],
  [/^use of untyped nil/, () => "Go cannot know the type of `nil` here. Say it: `var x *int`."],
  [/^expression in (defer|go) must be function call/, ([, k]) => `\`${k}\` needs a call, with brackets: \`${k} f()\`.`],
  [/operator % not defined/, () => "`%` works only with whole numbers. For numbers with a point, use `math.Mod`."],
  [/operator (\S+) not defined on (.+) \(.*type (.+)\)/, ([, o, , t]) => `\`${o}\` does not work with values of type \`${t}\`.`],
  [/^invalid map key type/, () => "The key of a map must be something that can be compared with `==`. A slice, a map and a function cannot be a key."],
  [/\(type\) is not an expression/, () => "This is the name of a type, and a value is needed here."],
];

const CRASHES = [
  [/index out of range \[(-?\d+)\] with length (\d+)/, ([, i, n]) => n === "0" ? `The program asked for item ${i}, but there are no items at all. Check \`len\` first.` : `The program asked for item ${i}, but there are only ${n}, with the numbers 0 to ${Number(n) - 1}.${i === n ? " The last one is `s[len(s)-1]`, and a loop goes on while `i < len(s)`, not `i <= len(s)`." : ""}`],
  [/index out of range \[(-\d+)\]/, ([, i]) => `The program asked for item ${i}. Items start at 0. An index that counts down, or a \`- 1\` with an empty slice, does this.`],
  [/slice bounds out of range/, () => "The program cut a slice or a string past its end, or with the start after the end. Check both numbers against `len`."],
  [/nil pointer dereference/, () => "A pointer was `nil`, and the program used what it points to. Check it first: `if p != nil`. In a list or a tree, this is the step after the last node."],
  [/assignment to entry in nil map/, () => "The map was never made, so nothing can be stored in it. Make it first: `m := map[string]int{}` or `make(map[string]int)`."],
  [/integer divide by zero/, () => "The program divided by 0. Check the number first."],
  [/all goroutines are asleep/, () => "Every goroutine waits for something that will never come. Someone receives and nobody sends, someone sends and nobody receives, a channel is never closed, or a `WaitGroup` waits for a `Done` that is missing."],
  [/stack overflow|goroutine stack exceeds/, () => "A function kept calling itself and never stopped. Check that it has a base case, and that every call comes closer to it."],
  [/send on closed channel/, () => "The program sent to a channel that was already closed. Only the sender should close a channel, after the last value."],
  [/close of closed channel/, () => "The channel was closed twice."],
  [/close of nil channel/, () => "The channel was never made. Make it with `make(chan int)`."],
  [/negative WaitGroup counter/, () => "`Done` was called more often than `Add`. Call `Add` once for each goroutine, before it starts."],
  [/concurrent map/, () => "Two goroutines used the same map at the same time. Guard it with a `sync.Mutex`."],
  [/interface conversion: .* is (.+), not (.+)/, ([, a, b]) => `The value holds \`${a}\`, not \`${b}\`. Ask first: \`v, ok := x.(${b.trim()})\`.`],
  [/makeslice: (?:len|cap) out of range/, () => "`make` got a negative or a much too large length."],
  [/^panic: /, () => "The program called `panic`, or a package that it uses did. The words after `panic:` say why."],
];

function find(rules, message, about) {
  for (const [pattern, words] of rules) {
    const m = pattern.exec(message);
    if (m) return words(m, about);
  }
  return "";
}

// explainMistake explains one message of the compiler, or returns "".
export const explainMistake = (message, code = "", line = 0) => find(COMPILER, message, { code, source: code.split("\n")[line - 1] ?? "" });

// explainCrash explains what a program wrote when it crashed. It also finds
// the line of the learner's own file where that happened.
// With the names of the files of a project, it says which file it was.
export function explainCrash(stderr, project) {
  const at = /^(panic|fatal error|runtime): .*/m.exec(stderr);
  if (!at) return { text: "", line: 0 };
  const text = find(CRASHES, stderr.slice(at.index), {});
  if (project) {
    for (const [, path, line] of stderr.matchAll(/^\s+(\S+\.go):(\d+)/gm)) {
      const file = project.names.find((n) => path === `${project.module}/${n}` || path === "/w/" + n);
      if (file) return { text, file, line: Number(line) };
    }
    return { text, line: 0 };
  }
  const line = Number(/^\s+(?:(?!cmd\/)\S)*?(?<!cmd\/)\bmain\.go:(\d+)/m.exec(stderr)?.[1] ?? 0);
  return { text, line };
}
