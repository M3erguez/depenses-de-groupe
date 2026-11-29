/**
 * Rendu du PDF (jsPDF + jspdf-autotable, importés à la demande : le chunk est précaché par le service
 * worker, donc l'export marche hors ligne). Polices standard (Helvetica, WinAnsi) : accents et « € »
 * s'affichent ; le texte est nettoyé en amont (`nettoyerPdf`).
 */
import { nettoyerPdf, type DonneesPdf, type TablePdf } from './donnees';

const MARGE = 14;
const VERT: [number, number, number] = [31, 95, 74];

const net = (t: string[]) => t.map(nettoyerPdf);

export async function genererPdf(d: DonneesPdf): Promise<Blob> {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  doc.setProperties({ title: d.titre, subject: 'Dépenses de groupe' });
  const largeur = doc.internal.pageSize.getWidth();
  let y = MARGE;

  const place = (hauteur: number) => {
    if (y + hauteur > doc.internal.pageSize.getHeight() - MARGE) {
      doc.addPage();
      y = MARGE;
    }
  };
  const titreSection = (t: string) => {
    place(14);
    y += 4;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(...VERT);
    doc.text(nettoyerPdf(t), MARGE, y);
    doc.setTextColor(0, 0, 0);
    y += 3;
  };
  const texte = (lignes: string[], taille = 10) => {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(taille);
    for (const l of lignes) {
      for (const morceau of doc.splitTextToSize(nettoyerPdf(l), largeur - 2 * MARGE) as string[]) {
        place(6);
        y += 5;
        doc.text(morceau, MARGE, y);
      }
    }
    y += 3;
  };
  const table = (t: TablePdf, vide: string) => {
    if (t.lignes.length === 0) {
      texte([vide]);
      return;
    }
    autoTable(doc, {
      startY: y,
      margin: { left: MARGE, right: MARGE },
      head: [net(t.colonnes)],
      body: t.lignes.map((l) =>
        net(l.cells).map((c, i) => ({
          content: l.retrait && i === 0 ? `   ${c}` : c,
          styles: l.gras ? { fontStyle: 'bold' as const } : {},
        })),
      ),
      foot: t.pied ? [net(t.pied)] : undefined,
      showFoot: 'lastPage',
      // Colonnes de montants alignées à droite, en-tête et total compris.
      didParseCell: (h) => {
        if (t.droite.includes(h.column.index)) h.cell.styles.halign = 'right';
      },
      styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 1.6, overflow: 'linebreak' },
      headStyles: { fillColor: VERT, textColor: 255 },
      footStyles: { fillColor: [235, 240, 238], textColor: 0, fontStyle: 'bold' },
    });
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 3;
  };

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  y += 6;
  doc.text(doc.splitTextToSize(d.titre, largeur - 2 * MARGE) as string[], MARGE, y);
  y += 2;
  texte(d.entete);

  titreSection('Membres');
  table(d.membres, 'Aucun membre.');
  titreSection('Dépenses');
  table(d.depenses, 'Aucune dépense.');
  titreSection('Transferts et cagnotte');
  table(d.mouvements, 'Aucun transfert ni mouvement de cagnotte.');
  titreSection('Total du séjour');
  texte([d.totalSejour], 12);
  titreSection('Soldes');
  table(d.soldes, 'Aucun solde.');
  titreSection('Cagnotte');
  texte(d.cagnotte);
  titreSection(d.titreVirements);
  if (d.virements.lignes.length > 0) table(d.virements, '');
  if (d.remarqueVirements) texte([d.remarqueVirements]);

  // Pied de page : numéro de page.
  const n = doc.getNumberOfPages();
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(120, 120, 120);
  for (let i = 1; i <= n; i++) {
    doc.setPage(i);
    doc.text(`${nettoyerPdf(d.titre)} - page ${i}/${n}`, largeur / 2, doc.internal.pageSize.getHeight() - 7, { align: 'center' });
  }
  return doc.output('blob');
}
