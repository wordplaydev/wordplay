<script lang="ts">
    import type Words from '#nodes/Words.ts';
    import NodeSequenceView from '#components/editor/nodes/NodeSequenceView.svelte';
    import NodeView, {
        type Format,
    } from '#components/editor/nodes/NodeView.svelte';

    interface WordProps {
        node: Words;
        format: Format;
    }

    let { node, format }: WordProps = $props();
</script>

<!-- Plain words have no "+" of their own: the paragraph's adds after them,
     and two in a row said nothing about which was which. -->
<NodeView node={[node, 'open']} {format} replaceable /><span
    class="words {format.block ? 'blocks' : ''} {node.getFormat()}"
    ><NodeSequenceView
        {node}
        field="segments"
        filtered={node.getNodeSegments()}
        empty="menu"
        add={node.open !== undefined}
        {format}
        wrap
        breaks
    /></span
><NodeView node={[node, 'close']} {format} empty="hide" />

<style>
    .words.blocks {
        display: flex;
        flex-direction: row;
        align-items: baseline;
    }

    .italic :global(.Token) {
        font-style: italic;
    }
    .underline :global(.Token) {
        text-decoration: underline;
    }
    .light :global(.Token) {
        font-weight: 300;
    }
    .bold :global(.Token) {
        font-weight: bold;
    }
    .extra :global(.Token) {
        font-weight: 900;
    }
</style>
