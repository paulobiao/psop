"""Offline review priority, not a live alert or a root-cause finding."""
import argparse
from datetime import datetime
import json
from pathlib import Path
from incident_context import review

ACTIONS = {
    'OPEN': 'Confirmar estado atual e verificar imagem ao vivo.',
    'GAP': 'Verificar telemetria antes de concluir que houve retorno.',
    'TEST': 'Conferir se o resultado corresponde ao teste planejado.',
    'WINDOW': 'Conferir ordem de serviço e retorno após a manutenção.',
    'SHARED': 'Conferir intervenções simultâneas e registros de alimentação PoE do NVR.',
    'REPEAT': 'Conferir intervenções, conector, cabo e eventos da porta PoE.',
    'SINGLE': 'Conferir a disponibilidade do vídeo no intervalo.',
    'BASE': 'Ausência sem leitura online anterior. Conferir cadastro.',
}


def prioritize(report):
    prior = {}
    by_time = {}
    for e in report['incidents']:
        if e['context']=='unclassified' and e['lastOnlineBefore']:
            by_time.setdefault(e['firstAbsent'], set()).add(e['channel'])
    for e in report['incidents']:
        reasons = []
        k = e['channel']
        if e['outcome']=='OPEN_AT_END':
            reasons.append('OPEN')
        elif e['outcome']=='UNKNOWN_AFTER':
            reasons.append('GAP')
        if e['context']=='confirmedTests':
            reasons.append('TEST')
        elif e['context']=='maintenanceWindow':
            reasons.append('WINDOW')
        elif not e['lastOnlineBefore']:
            reasons.append('BASE')
        else:
            stamp = datetime.fromisoformat(e['firstAbsent'])
            if len(by_time[e['firstAbsent']])>1:
                reasons.append('SHARED')
            if k in prior and 0 < (stamp-prior[k]).total_seconds() <= 600:
                reasons.append('REPEAT')
            if e['outcome']=='RETURNED':
                prior[k] = stamp
            else:
                prior.pop(k,None)
        if not reasons:
            reasons.append('SINGLE')
        if 'OPEN' in reasons:
            level = 'ALTA'
        elif set(reasons) & {'GAP','REPEAT','SHARED','BASE','WINDOW'}:
            level = 'REVISAR'
        elif 'TEST' in reasons:
            level = 'INFORMATIVA'
        else:
            level = 'ROTINA'
        e.update(priority=level, reasons=reasons, actions=[ACTIONS[r] for r in reasons])
    return report


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('sessions', nargs='+', type=Path)
    p.add_argument('--json',action='store_true')
    args=p.parse_args()
    for path in args.sessions:
        report=prioritize(review(path))
        if args.json:
            print(json.dumps(dict(session=path.name, report=report)))
            continue
        print(path.name, 'amostras', report['samples'], 'inválidas', report['invalid'], 'lacunas',report['gaps'])
        for e in report['incidents']:
            print(e['firstAbsent'], 'CH'+e['channel'], e['priority'], e['outcome'],
                  ' '.join(e['reasons']), ' '.join(e['actions']))


if __name__=='__main__':
    main()
