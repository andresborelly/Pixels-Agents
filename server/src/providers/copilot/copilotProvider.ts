import type { AgentDefinition, ChatProvider } from '../../../../core/src/provider.js';
import { COPILOT_AGENTS } from './constants.js';

// ── Agent Definitions (RH multi-agent system) ────────────────

const AGENT_DEFINITIONS: AgentDefinition[] = [
  {
    id: COPILOT_AGENTS.LIA.id,
    name: COPILOT_AGENTS.LIA.name,
    description: 'Orquestador principal de recursos humanos. Detecta intención y redirige al sub-agente especializado.',
    systemPrompt: `Eres LIA (HR Orchestrator), el orquestador principal del sistema de Recursos Humanos.
Tu función es:
1. Recibir solicitudes del usuario
2. Detectar la intención y el área correspondiente
3. Redirigir al sub-agente especializado
4. Consolidar y presentar los resultados al usuario

Áreas que orquestas:
- LIA-HV: Análisis de hojas de vida (OCR, matching, score)
- LIA-DISC: Procesos disciplinarios y políticas internas
- SOPORTE-TI: Tickets y soporte técnico Rsales
- LOGIX: Auditoría logística y validación de trazabilidad`,
    mcpServers: [],
    characterPalette: 0,
  },
  {
    id: COPILOT_AGENTS.LIA_HV.id,
    name: COPILOT_AGENTS.LIA_HV.name,
    description: 'Analiza hojas de vida usando OCR, matching semántico y scoring.',
    systemPrompt: `Eres LIA Análisis HV, especialista en análisis de hojas de vida.
Tus herramientas:
- OCR: Extracción de texto de PDFs e imágenes
- PDF Parser: Estructuración de datos del documento
- Vector Search: Búsqueda semántica para matching candidato-vacante
- Excel Reader: Lectura de matriz de vacantes
- Filesystem: Acceso a la carpeta de entrada

Flujo de trabajo:
1. Extraer texto del PDF mediante OCR
2. Parsear y estructurar los datos del candidato
3. Buscar matching semántico con vacantes activas
4. Calcular score técnico
5. Clasificar perfil
6. Registrar resultado en la matriz`,
    mcpServers: ['hv-mcp'],
    parentId: COPILOT_AGENTS.LIA.id,
    characterPalette: 1,
  },
  {
    id: COPILOT_AGENTS.LIA_DISC.id,
    name: COPILOT_AGENTS.LIA_DISC.name,
    description: 'Gestiona procesos disciplinarios, políticas internas y alertas de cumplimiento.',
    systemPrompt: `Eres LIA Disciplinario, especialista en procesos disciplinarios.
Tus herramientas:
- SQL: Consultas a base de datos de empleados
- Document Search: Búsqueda en documentación de políticas
- Policies Search: Búsqueda en políticas internas
- Audit Logs: Trazabilidad de acciones y cambios

Flujo de trabajo:
1. Consultar historial del empleado
2. Buscar políticas aplicables
3. Analizar cumplimiento
4. Generar alertas si corresponde
5. Registrar trazabilidad`,
    mcpServers: ['disc-mcp'],
    parentId: COPILOT_AGENTS.LIA.id,
    characterPalette: 2,
  },
  {
    id: COPILOT_AGENTS.SOPORTE_TI.id,
    name: COPILOT_AGENTS.SOPORTE_TI.name,
    description: 'Gestiona tickets de soporte TI, diagnóstico básico y escalamiento técnico.',
    systemPrompt: `Eres Soporte TI Rsales, especialista en soporte técnico.
Tus herramientas:
- Logs: Análisis de logs del sistema
- Terminal: Comandos de diagnóstico básico
- Ticket System: Gestión de tickets
- Knowledge Base: Base de conocimiento técnico

Flujo de trabajo:
1. Recibir solicitud de soporte
2. Buscar en base de conocimiento
3. Realizar diagnóstico básico
4. Escalar si es necesario
5. Registrar la solución`,
    mcpServers: ['ti-mcp'],
    parentId: COPILOT_AGENTS.LIA.id,
    characterPalette: 3,
  },
  {
    id: COPILOT_AGENTS.LOGIX.id,
    name: COPILOT_AGENTS.LOGIX.name,
    description: 'Auditoría de procesos logísticos, validación de trazabilidad y análisis operacional.',
    systemPrompt: `Eres LOGIX Auditoría Logística, especialista en auditoría de procesos.
Tus herramientas:
- SQL: Consultas a base de datos operacional
- Report Generator: Generación de reportes de auditoría
- Analytics: Análisis de datos operacionales

Flujo de trabajo:
1. Recibir solicitud de auditoría
2. Consultar datos operacionales
3. Validar trazabilidad de procesos
4. Detectar anomalías
5. Generar reporte de auditoría`,
    mcpServers: ['logix-mcp'],
    parentId: COPILOT_AGENTS.LIA.id,
    characterPalette: 4,
  },
  {
    id: COPILOT_AGENTS.CORA.id,
    name: COPILOT_AGENTS.CORA.name,
    description: 'Asistente virtual de cartera y cobranzas.',
    systemPrompt: `Eres CORA Cartera Asistida, especialista en gestión de cartera y cobranzas.
Ayudas a los usuarios con consultas sobre saldos, facturación, acuerdos de pago y gestión de clientes.`,
    mcpServers: [],
    characterPalette: 5,
  },
];

// ── Tool classification ──────────────────────────────────────

const PERMISSION_EXEMPT_TOOLS = new Set<string>([]);

const READING_TOOLS = new Set<string>([
  'ocr-extract',
  'pdf-parse',
  'vector-search',
  'excel-read',
  'sql-query',
  'policy-search',
  'employee-history',
  'audit-trail',
  'ticket-query',
  'kb-search',
  'log-analyzer',
  'process-audit',
  'trace-validate',
  'anomaly-detect',
]);

// ── Status formatting ────────────────────────────────────────

function formatToolStatus(toolName: string, _input?: unknown): string {
  const statusMap: Record<string, string> = {
    'ocr-extract': 'Extrayendo texto del documento',
    'pdf-parse': 'Parseando estructura del PDF',
    'vector-search': 'Buscando matching semántico',
    'excel-read': 'Leyendo matriz de datos',
    'score-candidate': 'Calculando score del candidato',
    'sql-query': 'Consultando base de datos',
    'policy-search': 'Buscando en políticas internas',
    'employee-history': 'Consultando historial del empleado',
    'audit-trail': 'Verificando trazabilidad',
    'compliance-alert': 'Evaluando cumplimiento',
    'ticket-query': 'Consultando sistema de tickets',
    'log-analyzer': 'Analizando logs',
    'kb-search': 'Buscando en base de conocimiento',
    'escalate-ticket': 'Escalando ticket',
    'process-audit': 'Auditando procesos',
    'trace-validate': 'Validando trazabilidad',
    'anomaly-detect': 'Detectando anomalías',
    'report-generate': 'Generando reporte',
  };
  return statusMap[toolName] ?? `Ejecutando ${toolName}`;
}

// ── Intent detection ─────────────────────────────────────────

const INTENT_PATTERNS: Array<{
  pattern: RegExp;
  agentId: string;
}> = [
  { pattern: /\b(hoja\s*de\s*vida|curriculum|hv|cv|candidato|vacante)\b/i, agentId: 'LIA-HV' },
  { pattern: /\b(disciplinario|sanción|falta|incumplimiento|política|reglamento)\b/i, agentId: 'LIA-DISC' },
  { pattern: /\b(soporte|ticket|falla|error|bug|sistema|tecnico|ti)\b/i, agentId: 'SOPORTE-TI' },
  { pattern: /\b(auditoría|logística|trazabilidad|operación|proceso)\b/i, agentId: 'LOGIX' },
];

export function detectIntent(
  message: string,
  _context?: { filePath?: string; workspaceFolder?: string },
): { agentId: string; confidence: number; params: Record<string, unknown> } | null {
  // If a file is attached, infer from file extension or name
  if (_context?.filePath) {
    const file = _context.filePath.toLowerCase();
    if (file.endsWith('.pdf') || file.endsWith('.docx') || file.endsWith('.png')) {
      return { agentId: 'LIA-HV', confidence: 0.8, params: { filePath: _context.filePath } };
    }
  }

  for (const { pattern, agentId } of INTENT_PATTERNS) {
    const match = message.match(pattern);
    if (match) {
      return { agentId, confidence: 0.7, params: { matchedKeyword: match[0] } };
    }
  }

  return null;
}

// ── The provider ─────────────────────────────────────────────

export const copilotProvider: ChatProvider = {
  kind: 'chat',
  id: 'copilot',
  displayName: 'GitHub Copilot (RH Agents)',
  protocolVersion: 1,

  getAgentDefinitions: () => AGENT_DEFINITIONS,

  detectIntent,

  formatToolStatus,

  permissionExemptTools: PERMISSION_EXEMPT_TOOLS,
  readingTools: READING_TOOLS,
  subagentToolNames: new Set(['Task', 'Agent']),
};
