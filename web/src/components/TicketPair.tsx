import Icon from './Icons'

/** Two die-cut paper tickets for the search desk and the empty saved collection. */
export default function TicketPair({ saved = false }: { saved?: boolean }) {
  return (
    <span className="ticket-pair" aria-hidden="true">
      <span className="mini-ticket spare"><i className="barcode" /></span>
      <span className="mini-ticket">
        <Icon name={saved ? 'heart' : 'bolt'} size={44} fill />
        <b>Surge</b>
        <i className="barcode" />
      </span>
    </span>
  )
}
