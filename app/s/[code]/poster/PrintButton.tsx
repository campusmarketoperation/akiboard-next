'use client'

export default function PrintButton() {
  return <button type="button" onClick={() => window.print()}>このポップを印刷する</button>
}
