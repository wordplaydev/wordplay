/**
 * Which keyboard keys does a project actually listen for?
 *
 * Touch devices have no arrow keys and no room for a keyboard over the stage,
 * so when a project only checks a handful of keys we can offer those keys as
 * tappable buttons instead of summoning the on-screen keyboard. That is only
 * safe when we can bound the set, so every shape we can't interpret answers
 * `unbounded` and leaves today's soft-keyboard behavior alone.
 *
 * This runs on every project revision, so it reads only the caches Project
 * already maintains — the evaluation index and the reference index — and never
 * walks the AST itself. See the note on `getReferencesInSource` for why.
 */

import type Project from '#db/projects/Project.ts';
import type Context from '#nodes/Context.ts';
import type Node from '#nodes/Node.ts';
import Bind from '#nodes/Bind.ts';
import BinaryEvaluate from '#nodes/BinaryEvaluate.ts';
import Block from '#nodes/Block.ts';
import Conditional from '#nodes/Conditional.ts';
import Changed from '#nodes/Changed.ts';
import Evaluate from '#nodes/Evaluate.ts';
import FunctionDefinition from '#nodes/FunctionDefinition.ts';
import Input from '#nodes/Input.ts';
import ListLiteral from '#nodes/ListLiteral.ts';
import NoneLiteral from '#nodes/NoneLiteral.ts';
import PropertyReference from '#nodes/PropertyReference.ts';
import StructureDefinition from '#nodes/StructureDefinition.ts';
import TextLiteral from '#nodes/TextLiteral.ts';
import { EQUALS_SYMBOL, NOT_EQUALS_SYMBOL } from '#parser/Symbols.ts';
import type Locales from '#locale/Locales.ts';
import { canonicalizeKeyName } from '#input/Key/Key.ts';

/**
 * What pressing a key does, when the code says so plainly: the key's comparison
 * is the condition of a conditional whose branch calls one of the creator's own
 * functions. That function's name is the most honest label a key can carry, and
 * it is already in the reader's language whenever the program is.
 */
export type KeyActions = Map<string, FunctionDefinition>;

export type KeyAnalysis =
    /** The project responds to exactly these canonical keys. */
    | { kind: 'specific'; keys: Set<string>; actions: KeyActions }
    /** Key events matter, but the key itself is never inspected. */
    | { kind: 'any' }
    /**
     * The key's text flows somewhere we can't bound, so the soft keyboard has to
     * stay reachable. `keys` still holds any the project provably compares
     * against: a program can guard on a couple of literals and then convert or
     * index with the key, and offering the keys we did prove is far better than
     * offering none, as long as we don't also take the keyboard away.
     */
    | { kind: 'unbounded'; keys: Set<string>; actions: KeyActions };

/**
 * More buttons than this would occlude the stage and shrink below a usable
 * touch target, so a project that wants that many keys keeps the keyboard.
 */
export const MaxKeyPadKeys = 12;

/** The keys `Placement` reads directly from the keyboard, which no analysis
 * can see because the mapping lives in the stage, not the project. */
export const PlacementKeys = [
    'ArrowLeft',
    'ArrowRight',
    'ArrowUp',
    'ArrowDown',
    '-',
    '=',
];

/** How far to follow a value through binds and calls before giving up. */
const MaxDepth = 4;

type Collector = {
    keys: Set<string>;
    actions: KeyActions;
    /** Keys whose comparisons lead to different functions. A wrong label is
     *  worse than none, so these never get one, however many later agree. */
    ambiguous: Set<string>;
    unbounded: boolean;
    /** Binds already followed, so a recursive function can't loop forever. */
    visited: Set<Bind>;
};

type Trace = {
    project: Project;
    locales: Locales;
    collector: Collector;
};

/** Analyses are pure in the project, and every edit makes a new one. */
const cache = new WeakMap<Project, KeyAnalysis>();

export default function analyzeProjectKeys(project: Project): KeyAnalysis {
    const cached = cache.get(project);
    if (cached !== undefined) return cached;
    const analysis = compute(project);
    cache.set(project, analysis);
    return analysis;
}

function compute(project: Project): KeyAnalysis {
    // The evaluation index is built by analysis, which is memoized on the
    // project and already run for conflicts before a stage renders.
    project.analyze();
    const keyDefinition = project.shares.input.Key;
    const keyBind = keyDefinition.inputs[0];
    const collector: Collector = {
        keys: new Set(),
        actions: new Map(),
        ambiguous: new Set(),
        unbounded: false,
        visited: new Set(),
    };
    const trace: Trace = {
        project,
        locales: project.basis.locales,
        collector,
    };

    for (const evaluate of project.getEvaluationsOf(keyDefinition)) {
        const context = project.getNodeContext(evaluate);
        const filter =
            keyBind === undefined
                ? undefined
                : evaluate.getInput(keyBind, context);
        // An author-supplied filter names the key outright; no filter means
        // the stream reports every key, so we follow where its value goes.
        if (filter instanceof TextLiteral) addLiteral(filter, trace);
        else if (filter === undefined || filter instanceof NoneLiteral)
            traceUse(evaluate, trace, 0);
        else collector.unbounded = true;
        if (collector.unbounded)
            return {
                kind: 'unbounded',
                keys: bounded(collector.keys),
                actions: collector.actions,
            };
    }

    if (project.getReferences(project.shares.input.Placement).length > 0)
        for (const key of PlacementKeys) collector.keys.add(key);

    // More keys than fit is its own kind of unbounded, and the pad is exactly
    // what we can't offer, so report none rather than an arbitrary subset.
    if (collector.keys.size > MaxKeyPadKeys)
        return { kind: 'unbounded', keys: new Set(), actions: new Map() };
    return collector.keys.size > 0
        ? { kind: 'specific', keys: collector.keys, actions: collector.actions }
        : { kind: 'any' };
}

/** The keys worth offering alongside an unbounded verdict: none, if there are
 *  more than a pad can show. */
function bounded(keys: Set<string>): Set<string> {
    return keys.size > MaxKeyPadKeys ? new Set() : keys;
}

/**
 * Collect a literal's key. Every translation counts, since one literal can
 * carry a variant per language, and each is canonicalized because programs
 * compare against localized key names (`Key.react` reports `'Space'`, not
 * `' '`) while the stage dispatches canonical ones.
 */
function addLiteral(literal: TextLiteral, trace: Trace) {
    for (const translation of literal.texts)
        trace.collector.keys.add(
            canonicalizeKeyName(translation.getText(), trace.locales),
        );
}

/**
 * If this key comparison decides a conditional whose branch calls one of the
 * creator's functions, remember that function as what the key does.
 */
function addAction(
    comparison: BinaryEvaluate,
    literal: TextLiteral,
    trace: Trace,
) {
    const { project, collector } = trace;
    const root = project.getRoot(comparison);
    if (root === undefined) return;
    // Parentheses around the comparison are a block of one statement.
    let condition: Node = comparison;
    let parent = root.getParent(condition);
    while (
        parent instanceof Block &&
        !parent.isRoot() &&
        parent.statements.length === 1
    ) {
        condition = parent;
        parent = root.getParent(condition);
    }
    if (!(parent instanceof Conditional) || parent.condition !== condition)
        return;
    const call = parent.yes;
    if (!(call instanceof Evaluate)) return;
    const fun = call.getFunction(project.getNodeContext(call));
    // Only the creator's own functions are named for what this program does;
    // a basis function's name describes the basis.
    if (!(fun instanceof FunctionDefinition) || !project.contains(fun)) return;
    for (const translation of literal.texts) {
        const key = canonicalizeKeyName(translation.getText(), trace.locales);
        if (collector.ambiguous.has(key)) continue;
        const prior = collector.actions.get(key);
        if (prior === undefined) collector.actions.set(key, fun);
        else if (prior !== fun) {
            collector.actions.delete(key);
            collector.ambiguous.add(key);
        }
    }
}

/** Follow a value that holds a key to wherever it is inspected. */
function traceUse(node: Node, trace: Trace, depth: number) {
    const { project, collector } = trace;
    if (collector.unbounded) return;
    if (depth > MaxDepth) {
        collector.unbounded = true;
        return;
    }

    const parent = project.getRoot(node)?.getParent(node);
    if (parent === undefined) {
        // A value that reaches nothing is never inspected.
        return;
    }
    const context = project.getNodeContext(parent);

    // `∆ key` asks whether a key happened, not which one.
    if (parent instanceof Changed) return;

    // A bind just renames the value; follow everything that reads it.
    if (parent instanceof Bind) {
        traceBind(parent, trace, depth);
        return;
    }

    if (parent instanceof BinaryEvaluate) {
        const operator = parent.getOperator();
        if (operator !== EQUALS_SYMBOL && operator !== NOT_EQUALS_SYMBOL) {
            collector.unbounded = true;
            return;
        }
        const other = parent.left === node ? parent.right : parent.left;
        if (other instanceof TextLiteral) {
            addLiteral(other, trace);
            if (operator === EQUALS_SYMBOL) addAction(parent, other, trace);
        }
        // Comparing against a structure's field bounds the key to whatever
        // that field is ever built with, which is how a project can keep its
        // keys in a table of data rather than in the comparison itself.
        else if (other instanceof PropertyReference)
            traceFieldLiterals(other, trace);
        else collector.unbounded = true;
        return;
    }

    if (parent instanceof Evaluate) {
        traceArgument(parent, node, context, trace, depth);
        return;
    }

    // Anything else — displayed, indexed with, stored, converted — could
    // involve any key at all.
    collector.unbounded = true;
}

/** Follow every reference to a bind holding a key. */
function traceBind(bind: Bind, trace: Trace, depth: number) {
    if (trace.collector.visited.has(bind)) return;
    trace.collector.visited.add(bind);
    for (const reference of trace.project.getReferences(bind)) {
        traceUse(reference, trace, depth + 1);
        if (trace.collector.unbounded) return;
    }
}

/**
 * A key passed to a function: follow the parameter it lands in, so a project
 * can handle its keys in a helper rather than inline.
 */
function traceArgument(
    evaluate: Evaluate,
    node: Node,
    context: Context,
    trace: Trace,
    depth: number,
) {
    // `['a' 'e'].has(key)` bounds the key to the list's own literals.
    if (evaluate.fun instanceof PropertyReference) {
        const receiver = evaluate.fun.structure;
        if (receiver instanceof ListLiteral) {
            const literals = receiver.values.filter(
                (value) => value instanceof TextLiteral,
            );
            if (literals.length === receiver.values.length) {
                for (const literal of literals) addLiteral(literal, trace);
                return;
            }
        }
    }

    const fun = evaluate.getFunction(context);
    // A structure construction stores the key for later; we can't tell where
    // it resurfaces. Basis functions are opaque for the same reason.
    if (!(fun instanceof FunctionDefinition)) {
        trace.collector.unbounded = true;
        return;
    }

    const parameter = parameterFor(evaluate, node, context);
    if (parameter === undefined) {
        trace.collector.unbounded = true;
        return;
    }
    traceBind(parameter, trace, depth);
}

/** Which parameter of this evaluation the given argument was passed as. */
function parameterFor(
    evaluate: Evaluate,
    node: Node,
    context: Context,
): Bind | undefined {
    const mapping = evaluate.getInputMapping(context);
    if (mapping === undefined) return undefined;
    for (const { expected, given } of mapping.inputs) {
        if (given === undefined) continue;
        const values = Array.isArray(given) ? given : [given];
        for (const value of values) {
            const expression = value instanceof Input ? value.value : value;
            if (expression === node) return expected;
        }
    }
    return undefined;
}

/**
 * Every literal a structure's field is ever constructed with. If any
 * construction computes the field instead, the set is open-ended.
 */
function traceFieldLiterals(reference: PropertyReference, trace: Trace) {
    const { project, collector } = trace;
    const context = project.getNodeContext(reference);
    const field = reference.resolve(context);
    if (!(field instanceof Bind)) {
        collector.unbounded = true;
        return;
    }
    const structure = project
        .getRoot(field)
        ?.getAncestors(field)
        .find((ancestor) => ancestor instanceof StructureDefinition);
    if (structure === undefined) {
        collector.unbounded = true;
        return;
    }
    const constructions = project.getEvaluationsOf(structure);
    if (constructions.length === 0) {
        collector.unbounded = true;
        return;
    }
    for (const construction of constructions) {
        const given = construction.getInput(
            field,
            project.getNodeContext(construction),
        );
        if (given instanceof TextLiteral) addLiteral(given, trace);
        else {
            collector.unbounded = true;
            return;
        }
    }
}
