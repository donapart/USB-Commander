import { ExecutionPlan, UsbDevice } from '../core/types';

export interface RiskAssessment {
    score: number; // 0-100 (0 = sicher, 100 = extrem gefährlich)
    level: 'safe' | 'low' | 'medium' | 'high' | 'critical';
    factors: RiskFactor[];
    recommendation: string;
}

export interface RiskFactor {
    name: string;
    severity: 'info' | 'warning' | 'critical';
    points: number;
    description: string;
}

export class RiskAnalyzer {
    public analyze(device: UsbDevice, plan: ExecutionPlan): RiskAssessment {
        const factors: RiskFactor[] = [];
        let totalScore = 0;

        // 1. System Disk Check
        if (device.isSystemDisk) {
            factors.push({
                name: 'System-Disk',
                severity: 'critical',
                points: 90,
                description: 'Dies ist vermutlich eine System-Festplatte. EXTREM GEFÄHRLICH!'
            });
            totalScore += 90;
        }

        // 2. Size Check
        if (device.sizeBytes > 256 * 1024 * 1024 * 1024) { // > 256GB
            factors.push({
                name: 'Große Kapazität',
                severity: 'warning',
                points: 20,
                description: `${(device.sizeBytes / 1024 / 1024 / 1024).toFixed(0)} GB - ungewöhnlich groß für USB-Stick`
            });
            totalScore += 20;
        }

        // 3. Bus Type
        if (device.busType && !['usb', 'unknown'].includes(device.busType)) {
            factors.push({
                name: 'Kein USB-Bus',
                severity: 'critical',
                points: 60,
                description: `Bus-Typ: ${device.busType} - vermutlich interne Festplatte`
            });
            totalScore += 60;
        }

        // 4. Missing Serial
        if (!device.serial) {
            factors.push({
                name: 'Keine Seriennummer',
                severity: 'warning',
                points: 10,
                description: 'Gerät kann nicht eindeutig identifiziert werden'
            });
            totalScore += 10;
        }

        // 5. Mounted Partitions
        const mountedCount = device.partitions?.filter(p => p.mountpoints.length > 0).length || 0;
        if (mountedCount > 0) {
            factors.push({
                name: 'Aktive Mountpoints',
                severity: 'warning',
                points: 15,
                description: `${mountedCount} Partition(en) sind gemountet - werden vor Schreibvorgang getrennt`
            });
            totalScore += 15;
        }

        // 6. Destructive Operation Check
        const destructiveSteps = plan.steps.filter(s => s.destructive).length;
        if (destructiveSteps > 0) {
            factors.push({
                name: 'Destruktive Operationen',
                severity: 'critical',
                points: 25,
                description: `${destructiveSteps} Schritt(e) werden Daten unwiderruflich löschen`
            });
            totalScore += 25;
        }

        // 7. No Verification
        const hasVerify = plan.steps.some(s => s.action === 'verify');
        if (!hasVerify && plan.operation === 'flash') {
            factors.push({
                name: 'Keine Verifizierung',
                severity: 'info',
                points: 5,
                description: 'Geschriebene Daten werden nicht verifiziert (schneller, aber unsicherer)'
            });
            totalScore += 5;
        }

        // Determine level
        let level: RiskAssessment['level'] = 'safe';
        if (totalScore >= 80) level = 'critical';
        else if (totalScore >= 50) level = 'high';
        else if (totalScore >= 25) level = 'medium';
        else if (totalScore > 0) level = 'low';

        // Recommendation
        let recommendation = '';
        switch (level) {
            case 'critical':
                recommendation = '🚫 ABBRUCH EMPFOHLEN! Sehr hohes Risiko von Datenverlust.';
                break;
            case 'high':
                recommendation = '⚠️ Hohes Risiko. Bitte Ziel-Gerät sorgfältig prüfen!';
                break;
            case 'medium':
                recommendation = '⚠️ Mittleres Risiko. Fortfahren mit Vorsicht.';
                break;
            case 'low':
                recommendation = '✓ Geringes Risiko. Operation sollte sicher sein.';
                break;
            case 'safe':
                recommendation = '✅ Sicher. Keine bekannten Risiken.';
                break;
        }

        return {
            score: Math.min(totalScore, 100),
            level,
            factors,
            recommendation
        };
    }

    public formatReport(assessment: RiskAssessment, device: UsbDevice, plan: ExecutionPlan): string {
        const lines = [
            `# Risiko-Analyse: ${plan.operation.toUpperCase()}`,
            '',
            `**Ziel:** ${device.label} (${(device.sizeBytes / 1024 / 1024 / 1024).toFixed(2)} GB)`,
            `**Risiko-Score:** ${assessment.score}/100`,
            `**Stufe:** ${this.getLevelEmoji(assessment.level)} ${assessment.level.toUpperCase()}`,
            '',
            `**${assessment.recommendation}**`,
            '',
            '## Risiko-Faktoren:',
            ''
        ];

        if (assessment.factors.length === 0) {
            lines.push('✅ Keine Risiken erkannt.');
        } else {
            assessment.factors.forEach(f => {
                const emoji = f.severity === 'critical' ? '🔴' : f.severity === 'warning' ? '🟡' : 'ℹ️';
                lines.push(`${emoji} **${f.name}** (+${f.points} Punkte)`);
                lines.push(`   ${f.description}`);
                lines.push('');
            });
        }

        lines.push('## Ausführungsplan:');
        lines.push('');
        plan.steps.forEach(s => {
            const icon = s.destructive ? '🔥' : '📝';
            lines.push(`${s.order}. ${icon} ${s.description}`);
            if (s.estimatedDuration) {
                lines.push(`   ⏱️ ${s.estimatedDuration}`);
            }
        });

        return lines.join('\n');
    }

    private getLevelEmoji(level: RiskAssessment['level']): string {
        switch (level) {
            case 'critical': return '🔴';
            case 'high': return '🟠';
            case 'medium': return '🟡';
            case 'low': return '🟢';
            case 'safe': return '✅';
        }
    }
}
