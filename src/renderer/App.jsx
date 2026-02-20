import { MemoryRouter as Router, Routes, Route } from 'react-router-dom';
import { ChakraProvider } from '@chakra-ui/react';
import './App.css';
import MainMenu from './components/main_menu';
import theme from './theme';

export default function App() {
  return (
    <ChakraProvider theme={theme}>
      <Router future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <Routes>
          <Route path="/" element={<MainMenu />} />
        </Routes>
      </Router>
    </ChakraProvider>
  );
}
