import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { Modal } from './Modal'

function Demo() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button onClick={() => setOpen(true)}>open</button>
      <button>behind</button>
      <Modal
        open={open}
        title="Delete this?"
        onClose={() => setOpen(false)}
        actions={
          <>
            <button onClick={() => setOpen(false)}>Cancel</button>
            <button>Delete</button>
          </>
        }
      >
        <p>It cannot be undone.</p>
      </Modal>
    </>
  )
}

describe('Modal', () => {
  it('is a dialog named by its title, and takes the focus without landing on a button', async () => {
    render(<Demo />)
    await userEvent.click(screen.getByText('open'))
    const dialog = screen.getByRole('dialog', { name: 'Delete this?' })
    expect(dialog).toHaveFocus()
  })

  it('keeps Tab inside, in both directions', async () => {
    const user = userEvent.setup()
    render(<Demo />)
    await user.click(screen.getByText('open'))

    await user.tab()
    expect(screen.getByText('Cancel')).toHaveFocus()
    await user.tab()
    expect(screen.getByText('Delete')).toHaveFocus()
    await user.tab()
    expect(screen.getByText('Cancel')).toHaveFocus()
    await user.tab({ shift: true })
    expect(screen.getByText('Delete')).toHaveFocus()
  })

  it('closes on Escape and gives the focus back to what opened it', async () => {
    const user = userEvent.setup()
    render(<Demo />)
    await user.click(screen.getByText('open'))
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByText('open')).toHaveFocus()
  })

  it('closes when the backdrop is pressed, not when the dialog is', async () => {
    render(<Demo />)
    await userEvent.click(screen.getByText('open'))
    fireEvent.mouseDown(screen.getByRole('dialog'))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    fireEvent.mouseDown(screen.getByRole('dialog').parentElement!)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})
