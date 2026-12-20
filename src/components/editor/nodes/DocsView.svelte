<script lang="ts">
    import type Docs from '#nodes/Docs.ts';
    import NodeSequenceView from '#components/editor/nodes/NodeSequenceView.svelte';
    import { type Format } from '#components/editor/nodes/NodeView.svelte';

    interface DocsProps {
        node: Docs;
        format: Format;
    }

    let { node, format }: DocsProps = $props();
</script>

<!-- A Docs is a list of per-language translations; each Doc folds on its own
     (DocView), since only a Doc has delimiters to collapse to. -->
<!-- No "+" row under the list: each doc offers another language beside its own
     (DocView), which keeps a comment to the height of its text. -->
<NodeSequenceView
    {node}
    field="docs"
    empty="menu"
    add={false}
    {format}
    direction="block"
/>
