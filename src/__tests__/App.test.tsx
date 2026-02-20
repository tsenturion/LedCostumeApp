import '@testing-library/jest-dom';
import { render } from '@testing-library/react';
import App from '../renderer/App';

jest.mock('../renderer/components/main_menu', () => {
  return function MainMenuMock() {
    return <div data-testid="main-menu">Main menu mock</div>;
  };
});

describe('App', () => {
  it('should render', () => {
    expect(render(<App />)).toBeTruthy();
  });
});
