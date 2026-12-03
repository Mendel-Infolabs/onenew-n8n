// Generated from n8n editor sources by scripts/onenew-draft/generate.mjs.
const CanvasConnectionMode = {
    Input: 'inputs',
    Output: 'outputs'
};
const NodeConnectionTypes = {
    Main: 'main'
};
const NODE_HALF_WIDTH = 48;
const EDGE_CURVE_OFFSET = 60;
const NODE_LABEL_OFFSET = 13;
export function createCanvasConnectionHandleString({ mode, type = NodeConnectionTypes.Main, index = 0 }) {
    return `${mode}/${type}/${index}`;
}
export function createCanvasConnectionId(connection) {
    return `[${connection.source}/${connection.sourceHandle}][${connection.target}/${connection.targetHandle}]`;
}
export function mapLegacyConnectionsToCanvasConnections(legacyConnections, nodes) {
    const mappedConnections = [];
    const nodeIdByName = new Map(nodes.map((n)=>[
            n.name,
            n.id
        ]));
    Object.keys(legacyConnections).forEach((fromNodeName)=>{
        const fromId = nodeIdByName.get(fromNodeName) ?? '';
        const fromConnectionTypes = Object.keys(legacyConnections[fromNodeName]);
        fromConnectionTypes.forEach((fromConnectionType)=>{
            const fromPorts = legacyConnections[fromNodeName][fromConnectionType];
            fromPorts?.forEach((toPorts, fromIndex)=>{
                toPorts?.forEach((toPort)=>{
                    const toNodeName = toPort.node;
                    const toId = nodeIdByName.get(toNodeName) ?? '';
                    const toConnectionType = toPort.type;
                    const toIndex = toPort.index;
                    const sourceHandle = createCanvasConnectionHandleString({
                        mode: CanvasConnectionMode.Output,
                        type: fromConnectionType,
                        index: fromIndex
                    });
                    const targetHandle = createCanvasConnectionHandleString({
                        mode: CanvasConnectionMode.Input,
                        type: toConnectionType,
                        index: toIndex
                    });
                    const connectionId = createCanvasConnectionId({
                        source: fromId,
                        sourceHandle,
                        target: toId,
                        targetHandle
                    });
                    if (fromId && toId) {
                        mappedConnections.push({
                            id: connectionId,
                            source: fromId,
                            target: toId,
                            sourceHandle,
                            targetHandle,
                            data: {
                                source: {
                                    node: fromNodeName,
                                    index: fromIndex,
                                    type: fromConnectionType
                                },
                                target: {
                                    node: toNodeName,
                                    index: toIndex,
                                    type: toConnectionType
                                }
                            }
                        });
                    }
                });
            });
        });
    });
    return mappedConnections;
}
export function previewEdgePath(nodes, connection) {
    const props = {
        workflow: {
            nodes
        }
    };
    function getEdgePath(connection) {
        const sourceNode = props.workflow.nodes.find((n)=>n.id === connection.source);
        const targetNode = props.workflow.nodes.find((n)=>n.id === connection.target);
        if (!sourceNode || !targetNode) return '';
        const sx = sourceNode.position.x + NODE_HALF_WIDTH;
        const sy = sourceNode.position.y - NODE_LABEL_OFFSET;
        const tx = targetNode.position.x - NODE_HALF_WIDTH;
        const ty = targetNode.position.y - NODE_LABEL_OFFSET;
        const dist = Math.abs(tx - sx);
        const cx = Math.min(EDGE_CURVE_OFFSET, dist * 0.4);
        return `M ${sx} ${sy} C ${sx + cx} ${sy}, ${tx - cx} ${ty}, ${tx} ${ty}`;
    }
    return getEdgePath(connection);
}
