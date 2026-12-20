<script lang="ts">
    import MenuTrigger from '#components/editor/menu/MenuTrigger.svelte';
    import ListLiteral from '#nodes/ListLiteral.ts';
    import type NoneLiteral from '#nodes/NoneLiteral.ts';
    import NodeView, {
        type Format,
    } from '#components/editor/nodes/NodeView.svelte';

    interface Props {
        node: NoneLiteral;
        format: Format;
    }

    let { node, format }: Props = $props();

    /** In a list, a ø stands for a value left out, like a rest in a melody, so
     *  it offers what could go there instead. */
    let inList = $derived(
        format.block &&
            format.editable &&
            format.root?.getParent(node) instanceof ListLiteral,
    );
</script>

<NodeView node={[node, 'none']} {format} />{#if inList}<MenuTrigger
        anchor={node}
    />{/if}
