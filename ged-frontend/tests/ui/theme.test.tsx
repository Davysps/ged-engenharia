import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeProvider } from '../../src/contexts/ThemeContext';
import { ThemeToggle } from '../../src/ui/theme-toggle';

describe('Tema claro/escuro (Fase 2)', () => {
  it('inicia claro por padrÃ£o e alterna para escuro aplicando a classe no html', async () => {
    localStorage.clear();
    render(
      <ThemeProvider>
        <ThemeToggle />
      </ThemeProvider>
    );

    const toggle = screen.getByRole('button', { name: 'Ativar tema escuro' });
    expect(document.documentElement).not.toHaveClass('dark');

    await userEvent.click(toggle);

    expect(document.documentElement).toHaveClass('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(localStorage.getItem('@GED:theme')).toBe('dark');

    const backToLight = screen.getByRole('button', { name: 'Ativar tema claro' });
    await userEvent.click(backToLight);
    expect(document.documentElement).not.toHaveClass('dark');
    expect(localStorage.getItem('@GED:theme')).toBe('light');
  });

  it('respeita a preferÃªncia salva anteriormente', () => {
    localStorage.setItem('@GED:theme', 'dark');
    const { unmount } = render(
      <ThemeProvider>
        <ThemeToggle />
      </ThemeProvider>
    );
    //     expect(document.documentElement).toHaveClass('dark');
    expect(screen.getByRole('button', { name: 'Ativar tema claro' })).toBeInTheDocument();
    unmount();
  });
});



